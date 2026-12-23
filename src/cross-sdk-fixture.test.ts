// v4.10.169 (D07D §8.2): cross-SDK shared fixture consumer (TS side).
// Reads the byte-identical copy of tkwf-dart-client/fixtures/cross-sdk-vectors.json
// so Dart and TypeScript SDKs execute the very same vectors and expect equal outcomes.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { DomainClientError, toErrorCode } from "./domain-client-error";
import { GraphQLTransport, type Transport, type TkwfCallOptions } from "./transport";
import { BaseHttpTransport } from "./base-http-transport";
import { DomainClientUser } from "./domain-client-user";
import { AuthCrypto, type AuthCryptoApi } from "./crypto";
import { parseRpcEventEnvelope, TkwfEventBus, type RpcEventData } from "./event";
import {
  QueryBuilderBase,
  createQueryBuilder,
  registerQueryBuilder,
  resetQueryBuilderRegistry,
  ENUM_META_TYPE,
} from "./query-builder";
import type {
  PredicateNode,
  StringFieldOperators,
  EnumFieldOperators,
  NumberFieldOperators,
  DecimalFieldOperators,
  DateFieldOperators,
  BooleanFieldOperators,
  SortNode,
  PagedResponse as PagedResponseShape,
} from "./query-builder-types";

interface FixtureEntity {
  id: number;
  userName: string;
  status: string;
  amount: string;
  createTime: string;
  isDeleted: boolean;
}

interface FixtureEntityFields {
  id: NumberFieldOperators<FixtureEntityFields>;
  userName: StringFieldOperators<FixtureEntityFields>;
  status: EnumFieldOperators<FixtureEntityFields>;
  amount: DecimalFieldOperators<FixtureEntityFields>;
  createTime: DateFieldOperators<FixtureEntityFields>;
  isDeleted: BooleanFieldOperators<FixtureEntityFields>;
}

interface FixtureEntityOrderByFields {
  id: SortNode;
  userName: SortNode;
  amount: SortNode;
  createTime: SortNode;
  isDeleted: SortNode;
}

type FixtureEntitySelectFields = Partial<Record<keyof FixtureEntity, true>>;

const fixturePath = fileURLToPath(
  new URL("../test-fixtures/cross-sdk/cross-sdk-vectors.json", import.meta.url),
);

const vectors = JSON.parse(readFileSync(fixturePath, "utf8")) as Record<string, any>;

// ── Fixture version ──────────────────────────────────────────────────────

describe("cross-sdk fixture: version", () => {
  it("fixtureVersion is 6", () => {
    expect(vectors.fixtureVersion).toBe(6);
  });
});

// ── Error mapping vectors ──────────────────────────────────────────────────

describe("cross-sdk fixture: errorMappings", () => {
  for (const vector of vectors.errorMappings as Array<Record<string, any>>) {
    it(vector.name as string, () => {
      expect(
        toErrorCode(
          vector.status as number,
          (vector.graphqlErrors ?? undefined) as unknown[] | undefined,
          (vector.responseBody ?? undefined) as string | undefined,
        ),
      ).toBe(vector.expected);
    });
  }
});

// ── RPC events vectors ───────────────────────────────────────────────────

function eventSnapshot(event: RpcEventData): Record<string, unknown> {
  const snapshot: Record<string, unknown> = {
    name: event.name,
    type: event.type,
    data: event.data,
    timestamp: event.timestamp,
  };
  if (event.triggeredBy !== undefined) snapshot.triggeredBy = event.triggeredBy;
  if (event.correlationId !== undefined) snapshot.correlationId = event.correlationId;
  return snapshot;
}

describe("cross-sdk fixture: events", () => {
  const events = vectors.events as Record<string, any>;

  for (const vector of events.parseCases as Array<Record<string, any>>) {
    it(vector.name as string, () => {
      const parsed = parseRpcEventEnvelope(vector.raw);
      expect(parsed.map(eventSnapshot)).toEqual(vector.expected);
    });
  }

  for (const vector of events.busCases as Array<Record<string, any>>) {
    it(vector.name as string, () => {
      const parsed = parseRpcEventEnvelope({ events: vector.events });
      const bus = new TkwfEventBus();
      let throwingCalls = 0;
      let recordingCalls = 0;
      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        const throwHandler = (): void => {
          throwingCalls += 1;
          throw new Error("expected handler failure");
        };
        const recordHandler = (): void => {
          recordingCalls += 1;
        };
        const unsubscribeThrowing = bus.on(vector.eventName as string, throwHandler);
        const unsubscribeRecording = bus.on(vector.eventName as string, recordHandler);
        for (const event of parsed) bus.emit(event);
        expect({ throwingCalls, recordingCalls }).toEqual({
          throwingCalls: vector.expectedThrowingCalls,
          recordingCalls: vector.expectedRecordingCalls,
        });
        unsubscribeThrowing();
        unsubscribeRecording();
        for (const event of parsed) bus.emit(event);
        expect({ throwingCalls, recordingCalls }).toEqual({
          throwingCalls: vector.expectedThrowingCalls,
          recordingCalls: vector.expectedRecordingCalls,
        });
      } finally {
        errorSpy.mockRestore();
      }
    });
  }
});

// ── Retry decision vectors ────────────────────────────────────────────────

describe("cross-sdk fixture: retry", () => {
  for (const vector of vectors.retry as Array<Record<string, any>>) {
    it(vector.name as string, () => {
      const error = new DomainClientError("fixture", vector.code as string);
      const ctx = {
        field: "fixture",
        type: vector.kind as "query" | "mutation",
        variables: (vector.variables ?? undefined) as Record<string, unknown> | undefined,
        ...(vector.idempotencyKey !== undefined ? { idempotencyKey: vector.idempotencyKey as string } : {}),
        timestamp: "",
      };
      expect(BaseHttpTransport.isOperationRetryable(error, ctx, vector.retryMutations as boolean))
        .toBe(vector.expected as boolean);
    });
  }
});

// ── Transport vectors ──────────────────────────────────────────────────────

function errorSnapshot(error: DomainClientError): Record<string, unknown> {
  const snapshot: Record<string, unknown> = {
    kind: "error",
    code: error.code,
  };
  if (error.httpStatus !== undefined) snapshot.httpStatus = error.httpStatus;
  if (error.retryAfterSeconds !== undefined) snapshot.retryAfterSeconds = error.retryAfterSeconds;
  if (error.translationKey !== undefined) snapshot.translationKey = error.translationKey;
  if (error.messageArgs !== undefined) snapshot.messageArgs = error.messageArgs;
  if (error.traceId !== undefined) snapshot.traceId = error.traceId;
  return snapshot;
}

describe("cross-sdk fixture: transport", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  for (const vector of vectors.transport as Array<Record<string, any>>) {
    it(vector.name as string, async () => {
      const operation = vector.operation as Record<string, any>;
      const expectedDocument = vector.expectedDocument as string;
      const networkError = vector.networkError === true;
      const response = (vector.response ?? null) as Record<string, any> | null;
      const requestBodies: Array<Record<string, any>> = [];

      vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, any>;
        requestBodies.push(body);
        expect(body.query).toBe(expectedDocument);
        if (networkError) {
          throw new TypeError("fetch failed");
        }
        const resp = response!;
        return new Response(String(resp.body), {
          status: resp.status as number,
          headers: (resp.headers ?? {}) as Record<string, string>,
        });
      });

      const transport = new GraphQLTransport({
        url: "http://localhost/graphql",
        retry: {
          maxAttempts: 1,
          baseDelaySeconds: 0,
          maxDelaySeconds: 0,
          jitter: false,
          retryOn: ["NETWORK_ERROR", "SERVER_ERROR"],
        },
      });

      const variables = (operation.variables ?? undefined) as Record<string, unknown> | undefined;
      const selection = (operation.selection ?? undefined) as string | undefined;
      const expected = vector.expected as Record<string, any>;

      let actual: Record<string, unknown>;
      try {
        const result = await transport.execute<Record<string, unknown>>({
          field: operation.field as string,
          type: operation.kind === "mutation" ? "mutation" : "query",
          variables,
          selection,
        });
        actual = { kind: "success", data: result };
      } catch (error) {
        expect(error).toBeInstanceOf(DomainClientError);
        actual = errorSnapshot(error as DomainClientError);
      }

      expect(actual).toEqual(expected);
      expect(requestBodies).toHaveLength(1);
      if (variables !== undefined && variables !== null) {
        expect(requestBodies[0].variables).toEqual(variables);
      }
    });
  }
});

// ── QueryBuilder vectors ───────────────────────────────────────────────────

class FixtureQueryBuilder extends QueryBuilderBase<
  FixtureEntity,
  FixtureEntityFields,
  FixtureEntityOrderByFields,
  FixtureEntitySelectFields
> {
  constructor(
    transport: Transport,
    resolverField: string,
    defaultFields: string[],
    sessionKey?: string,
    bearerToken?: string,
  ) {
    super(transport, resolverField, sessionKey, bearerToken);
    this.fixtureDefaultFields = defaultFields;
  }

  private readonly fixtureDefaultFields: string[];

  protected override defaultFields(): string[] {
    return this.fixtureDefaultFields;
  }

  protected override createFieldsProxy(): FixtureEntityFields {
    return this.createFieldsProxyFrom<FixtureEntityFields>(fixtureFieldsMeta());
  }
}

// 夹具 `queryBuilder.enumFields` 驱动元数据标记（单源：共享夹具声明哪些字段为枚举）。
const FIXTURE_FIELD_GQL_META: Record<string, string> = {
  id: "Long",
  userName: "String",
  status: "String",
  amount: "Decimal",
  createTime: "DateTime",
  isDeleted: "Boolean",
};

function fixtureFieldsMeta(): Record<string, string> {
  const enumFields = new Set<string>((vectors.queryBuilder?.enumFields ?? []) as string[]);
  const decimalFields = new Set<string>((vectors.queryBuilder?.decimalFields ?? []) as string[]);
  const meta: Record<string, string> = {};
  for (const [name, gqlType] of Object.entries(FIXTURE_FIELD_GQL_META)) {
    meta[name] = enumFields.has(name) ? ENUM_META_TYPE : gqlType;
    if (decimalFields.has(name) && gqlType !== "Decimal") {
      throw new Error(`Fixture decimalFields entry '${name}' must map to Decimal, got ${gqlType}`);
    }
  }
  return meta;
}

function buildPredicate(step: Record<string, any>): (fields: FixtureEntityFields) => PredicateNode<FixtureEntityFields> {
  const field = step.field as string;
  const operator = step.operator as string;
  return (fields: FixtureEntityFields) => {
    const ops = (fields as Record<string, any>)[field] as Record<string, (...args: unknown[]) => PredicateNode<FixtureEntityFields>>;
    if (!ops) throw new Error(`Unknown fixture field: ${field}`);
    if (operator === "isNull" || operator === "isNotNull") return ops[operator]();
    if (operator === "isFalse" || operator === "isTrue") return ops[operator]();
    return ops[operator](step.value);
  };
}

function applySyncFixtureStep(
  builder: QueryBuilderBase<FixtureEntity, any, any, any>,
  step: Record<string, any>,
): void {
  const op = step.op as string;
  switch (op) {
    case "where":
      builder.where(buildPredicate(step));
      break;
    case "orderBy":
      builder.orderBy((x) => {
        const sort = (x as Record<string, any>)[step.field as string] as SortNode;
        return step.direction === "desc" ? sort.desc() : sort.asc();
      });
      break;
    case "thenBy":
      builder.thenBy((x) => {
        const sort = (x as Record<string, any>)[step.field as string] as SortNode;
        return step.direction === "desc" ? sort.desc() : sort.asc();
      });
      break;
    case "select": {
      const selection: Record<string, true> = {};
      for (const field of step.fields as string[]) selection[field] = true;
      builder.select(selection as FixtureEntitySelectFields);
      break;
    }
    case "page":
      builder.page(step.number as number, step.size as number);
      break;
    case "take":
      builder.take(step.count as number);
      break;
    case "nextPage":
      builder.nextPage(step.size as number | undefined);
      break;
    default:
      throw new Error(`Unsupported fixture step: ${op}`);
  }
}

describe("cross-sdk fixture: queryBuilder", () => {
  const qbConfig = vectors.queryBuilder as Record<string, any>;
  const resolverField = qbConfig.resolverField as string;
  const defaults = (qbConfig.defaultFields as string[]).slice();

  beforeEach(() => {
    resetQueryBuilderRegistry();
    registerQueryBuilder(
      "FixtureEntity",
      (transport, field, sessionKey, bearerToken) =>
        new FixtureQueryBuilder(transport, field, defaults, sessionKey, bearerToken),
      resolverField,
    );
  });

  afterEach(() => {
    resetQueryBuilderRegistry();
    vi.restoreAllMocks();
  });

  for (const vector of qbConfig.cases as Array<Record<string, any>>) {
    it(vector.name as string, async () => {
      const documents: string[] = [];
      const pageResponse = (vector.pageResponse ?? null) as Record<string, any> | null;
      const transport: Transport = {
        execute: vi.fn(),
        executeRawGraphQL: (async (query: string) => {
          documents.push(query);
          const response = pageResponse ? { ...pageResponse } : {};
          // 响应按请求 selection 回填：query 未选 pageInfo 时不得凭空返回 pageInfo。
          if (pageResponse && !query.includes("pageInfo")) delete response.pageInfo;
          return { [resolverField]: response };
        }) as Transport["executeRawGraphQL"],
      };
      const builder = createQueryBuilder<FixtureEntity>("FixtureEntity", transport, undefined, resolverField);
      const steps = (vector.steps ?? []) as Array<Record<string, any>>;
      const expectedError = (vector.expectedError ?? null) as Record<string, any> | null;

      if (expectedError) {
        let caught: unknown;
        try {
          for (const step of steps) {
            if ((step.op as string) === "toPage") {
              throw new Error("Unsupported error-path async step: toPage");
            }
            applySyncFixtureStep(builder, step);
          }
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(DomainClientError);
        expect((caught as DomainClientError).code).toBe(expectedError.code);
        expect(documents).toHaveLength(0);
        return;
      }

      let firstPage: PagedResponseShape<FixtureEntity> | undefined;
      for (const step of steps) {
        if ((step.op as string) === "toPage") {
          const page = await builder.toPageAsync();
          if (!firstPage) firstPage = page;
        } else {
          applySyncFixtureStep(builder, step);
        }
      }

      const expectedDocuments = vector.expectedDocuments as string[] | undefined;
      if (expectedDocuments) {
        expect(documents).toEqual(expectedDocuments);
        const expectedFirst = vector.expectedFirstPage as Record<string, any>;
        expect(firstPage).toBeDefined();
        expect(firstPage!.pageNumber).toBe(expectedFirst.pageNumber);
        expect(firstPage!.pageSize).toBe(expectedFirst.pageSize);
        expect(firstPage!.totalCount).toBe(expectedFirst.totalCount);
        expect(firstPage!.items.length).toBe(expectedFirst.itemCount);
        expect(firstPage!.pageInfo?.endCursor).toBe(expectedFirst.endCursor);
        expect(firstPage!.pageInfo?.hasNextPage).toBe(expectedFirst.hasNextPage);
        return;
      }

      const expectedDocument = vector.expectedDocument as string | undefined;
      if (expectedDocument !== undefined) {
        expect(builder["compileGraphQL"]()).toBe(expectedDocument);
      }
      const expectedCount = vector.expectedCountDocument as string | undefined;
      if (expectedCount !== undefined) {
        expect(builder["compileGraphQLCountMode"]()).toBe(expectedCount);
      }
      expect(documents).toHaveLength(0);
    });
  }
});

// ── v4.10.173 CallOptions vectors ───────────────────────────────────────────

function tsAbortError(): Error {
  const err = new Error("The operation was aborted");
  err.name = "AbortError";
  return err;
}

function tsHangingFetch(_input: unknown, init?: RequestInit): Promise<Response> {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    const rejectWithReason = (): void => reject(signal?.reason ?? tsAbortError());
    if (signal?.aborted) {
      rejectWithReason();
      return;
    }
    signal?.addEventListener("abort", rejectWithReason, { once: true });
  });
}

describe("cross-sdk fixture: callOptions", () => {
  const callOptions = vectors.callOptions as Record<string, any>;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  for (const vector of callOptions.timeoutValidation as Array<Record<string, any>>) {
    it(vector.name as string, async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ data: { ping: true } }), { status: 200 }),
      );
      const transport = new GraphQLTransport({
        url: "http://localhost/graphql",
        retry: { maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [] },
      });
      const controller = new AbortController();
      if (vector.preCancelled === true) controller.abort();
      const call = transport.execute({
        field: "ping",
        type: "query",
        timeoutMs: vector.timeoutMs as number,
        ...(vector.preCancelled === true ? { signal: controller.signal } : {}),
      });
      if (vector.expectedCode === null) {
        await expect(call).resolves.toEqual({ ping: true });
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      } else {
        await expect(call).rejects.toMatchObject({ code: vector.expectedCode });
        expect(fetchSpy).not.toHaveBeenCalled();
      }
    });
  }

  for (const vector of callOptions.tenantResolution as Array<Record<string, any>>) {
    it(vector.name as string, async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ data: { ping: true } }), { status: 200 }),
      );
      const transport = new GraphQLTransport({
        url: "http://localhost/graphql",
        tenantId: vector.hostTenantId as string | null,
        ...(vector.providerConfigured === true
          ? { tenantIdProvider: () => vector.providerResult as string | null }
          : {}),
      });
      const call = vector.call as { mode: string; value?: string };
      const op: Record<string, unknown> = { field: "ping", type: "query" };
      if (call.mode === "suppress") op.tenantId = null;
      else if (call.mode === "specific") op.tenantId = call.value;
      await transport.execute(op as Parameters<GraphQLTransport["execute"]>[0]);
      const init = fetchSpy.mock.calls[0][1] as RequestInit | undefined;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const actual = Object.keys(headers).some((k) => k.toLowerCase() === "x-tenant-id")
        ? Object.entries(headers).find(([k]) => k.toLowerCase() === "x-tenant-id")?.[1]
        : undefined;
      expect(actual).toBe(vector.expected === null ? undefined : vector.expected);
    });
  }

  for (const vector of callOptions.timeoutAndCancel as Array<Record<string, any>>) {
    it(vector.name as string, async () => {
      const mode = vector.mode as string;
      const backoff = mode.endsWith("-backoff");
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        if (backoff) {
          return Promise.resolve(new Response("{}", { status: 503 }));
        }
        return tsHangingFetch(input, init);
      });
      const controller = new AbortController();
      let abortTimer: ReturnType<typeof setTimeout> | undefined;
      if (mode.startsWith("cancel")) {
        abortTimer = setTimeout(() => {
          controller.abort(vector.cancelReason as string | undefined);
        }, vector.cancelAfterMs as number);
      }
      const transport = new GraphQLTransport({
        url: "http://localhost/graphql",
        retry: {
          maxAttempts: 3,
          baseDelaySeconds: 1,
          maxDelaySeconds: 10,
          jitter: false,
          retryOn: ["NETWORK_ERROR", "SERVER_ERROR"],
        },
      });
      try {
        await expect(
          transport.execute({
            field: "ping",
            type: "query",
            timeoutMs: vector.timeoutMs as number,
            ...(mode.startsWith("cancel") ? { signal: controller.signal } : {}),
          }),
        ).rejects.toMatchObject({ code: vector.expectedCode });
        expect(fetchSpy).toHaveBeenCalledTimes(vector.expectedCalls as number);
      } finally {
        if (abortTimer !== undefined) clearTimeout(abortTimer);
      }
    });
  }
});

// ── v4.10.185 (B-30/C-33) host convenience methods CallOptions vectors ─────

function tsHeadersRecord(init?: RequestInit): Record<string, string> {
  const raw = init?.headers ?? {};
  if (Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [k, v] of raw) out[k] = v;
    return out;
  }
  if (raw instanceof Headers) {
    const out: Record<string, string> = {};
    raw.forEach((v, k) => { out[k] = v; });
    return out;
  }
  return { ...(raw as Record<string, string>) };
}

describe("cross-sdk fixture: hostCallOptions", () => {
  const hostCallOptions = vectors.hostCallOptions as Record<string, any>;
  const cases = (hostCallOptions?.cases ?? []) as Array<Record<string, any>>;
  it("hostCallOptions fixture has all 9 cases", () => {
    expect(cases.length).toBe(9);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  for (const vector of cases) {
    it(vector.name as string, async () => {
      let seenTenant: string | null = null;
      let requests = 0;
      let secureStep = 0;
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
        requests += 1;
        const headers = tsHeadersRecord(init);
        const tenantKey = Object.keys(headers).find((k) => k.toLowerCase() === "x-tenant-id");
        if (tenantKey !== undefined) seenTenant = headers[tenantKey];
        if (init?.signal?.aborted) {
          return Promise.reject(init.signal.reason ?? tsAbortError());
        }
        if (vector.transport === "hang") {
          return tsHangingFetch(input, init);
        }
        if (vector.transport === "secure") {
          secureStep += 1;
          const body = secureStep === 1
            ? {
              data: {
                requestChallenge: {
                  challengeToken: "Y3Q=", salt: "00112233445566778899aabbccddeeff", iterations: 1000,
                },
              },
            }
            : { data: { loginByContext: { success: true, sessionKey: "sk", userName: "fixture" } } };
          return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
        }
        if (vector.transport === "register") {
          return Promise.resolve(new Response(JSON.stringify({
            data: { registerSecure: { success: true } },
          }), { status: 200 }));
        }
        return Promise.resolve(new Response(JSON.stringify({
          data: { loginByPassword: { success: true, sessionKey: "sk", userName: "fixture" } },
        }), { status: 200 }));
      });

      const transport = new GraphQLTransport({
        url: "http://localhost/graphql",
        ...(vector.hostTenantId !== null ? { tenantId: vector.hostTenantId as string } : {}),
        retry: {
          maxAttempts: 1, baseDelaySeconds: 0, maxDelaySeconds: 0, jitter: false, retryOn: [],
        },
      });
      const user = new DomainClientUser({
        transport,
        storageKey: "fixture-host-call-options",
        useSecureLogin: vector.entry === "loginAsSecure",
      });
      const callOptions: TkwfCallOptions = {};
      if (vector.timeoutMs !== null) callOptions.timeoutMs = vector.timeoutMs as number;
      if (vector.preCancelled === true) {
        const ac = new AbortController();
        ac.abort();
        callOptions.signal = ac.signal;
      }
      if (vector.tenantMode === "specific") callOptions.tenantId = vector.tenantValue as string;
      else if (vector.tenantMode === "suppress") callOptions.tenantId = null;

      const phases: string[] = [];
      let outcome = "success";
      let errorCode: string | null = null;
      try {
        if (vector.entry === "secureLogin" || vector.entry === "registerSecure") {
          const delayMs = (vector.cryptoDelayMs ?? 0) as number;
          const fakeCrypto: AuthCryptoApi = {
            ...AuthCrypto,
            pbkdf2: async () => {
              if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
              return new Uint8Array(32);
            },
            hmac: async () => "deadbeef",
          };
          if (vector.entry === "registerSecure") {
            await user.registerSecure("fixture", "secret", {
              crypto: fakeCrypto,
              iterations: 1000,
            }, callOptions);
          } else {
            await user.loginSecure("fixture", "secret", {
              crypto: fakeCrypto,
              iterations: 1000,
              onProgress: (phase) => phases.push(phase),
            }, callOptions);
          }
        } else {
          await user.loginAs("fixture", "secret", callOptions);
        }
      } catch (err) {
        outcome = "error";
        expect(err).toBeInstanceOf(DomainClientError);
        errorCode = (err as DomainClientError).code;
      }

      const expected = vector.expected as Record<string, any>;
      expect(outcome).toBe(expected.outcome);
      expect(errorCode).toBe(expected.code);
      expect(seenTenant).toBe(expected.observedTenantId);
      if (expected.requests !== null) {
        expect(requests).toBe(expected.requests);
      }
      if (expected.progressPhases !== null) {
        expect(phases).toEqual(expected.progressPhases);
      }
      expect(fetchSpy).toHaveBeenCalledTimes(requests);
    });
  }
});
