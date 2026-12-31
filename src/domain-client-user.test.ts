import { describe, it, expect, vi, beforeEach } from "vitest";
import { DomainClientUser } from "./domain-client-user";
import { DomainClientError } from "./domain-client-error";
import type { Transport, ExternalLoginResult } from "./transport";
import { AuthCrypto, type AuthCryptoApi } from "./crypto";

function createMockTransport(): Transport {
  return {
    execute: vi.fn(),
  };
}

function createMockStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: vi.fn((key: string) => store.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { store.set(key, value); }),
    removeItem: vi.fn((key: string) => { store.delete(key); }),
    clear: () => store.clear(),
    get length() { return store.size; },
    key: (index: number) => [...store.keys()][index] ?? null,
  };
}

describe("DomainClientUser", () => {
  let transport: Transport;
  let storage: Storage;

  beforeEach(() => {
    transport = createMockTransport();
    storage = createMockStorage();
  });

  describe("session persistence", () => {
    it("restore() returns false when no stored session", () => {
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      expect(user.restore()).toBe(false);
      expect(user.isAuthenticated).toBe(false);
    });

    it("restore() loads session from storage when available", () => {
      storage.setItem("test", JSON.stringify({
        sessionKey: "sk_abc",
        userName: "admin",
        displayName: "Admin",
      }));
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      const result = user.restore();

      expect(result).toBe(true);
      expect(user.sessionKey).toBe("sk_abc");
      expect(user.isAuthenticated).toBe(true);
      expect(user.userName).toBe("admin");
      expect(user.displayName).toBe("Admin");
    });

    it("restore() returns false on corrupted JSON", () => {
      storage.setItem("test", "not-json");
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      expect(user.restore()).toBe(false);
    });
  });

  describe("loginAs()", () => {
    it("sends mutation type to transport (legacy plaintext path)", async () => {
      vi.mocked(transport.execute).mockResolvedValue({
        loginByPassword: { success: true, sessionKey: "sk_new" },
      });
      const user = new DomainClientUser({ transport, storage, storageKey: "test", useSecureLogin: false });

      await user.loginAs("admin", "secret");

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ field: "loginByPassword", type: "mutation" }),
      );
    });

    it("persists session on success (legacy plaintext path)", async () => {
      vi.mocked(transport.execute).mockResolvedValue({
        loginByPassword: { success: true, sessionKey: "sk_new", userName: "admin" },
      });
      const user = new DomainClientUser({ transport, storage, storageKey: "test", useSecureLogin: false });

      await user.loginAs("admin", "secret");

      expect(user.isAuthenticated).toBe(true);
      expect(user.sessionKey).toBe("sk_new");
      expect(storage.setItem).toHaveBeenCalled();
    });

    it("does not persist on failed login (legacy plaintext path)", async () => {
      vi.mocked(transport.execute).mockResolvedValue({
        loginByPassword: { success: false, message: "wrong password" },
      });
      const user = new DomainClientUser({ transport, storage, storageKey: "test", useSecureLogin: false });

      await user.loginAs("admin", "wrong");

      expect(user.isAuthenticated).toBe(false);
      expect(user.sessionKey).toBeNull();
    });
  });

  describe("loginSecure()", () => {
    it("performs challenge-response flow", async () => {
      const mockRequestChallenge = vi.mocked(transport.execute)
        .mockResolvedValueOnce({
          requestChallenge: {
            challengeToken: "dGhpcyBpcyBhIHRva2Vu", // fake base64
            salt: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6",
            iterations: 600000,
          },
        })
        .mockResolvedValueOnce({
          loginByContext: { success: true, sessionKey: "sk_secure" },
        });

      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      const result = await user.loginSecure("admin", "secret");

      expect(result.success).toBe(true);
      expect(result.sessionKey).toBe("sk_secure");
      // First call: requestChallenge
      expect(mockRequestChallenge).toHaveBeenNthCalledWith(1,
        expect.objectContaining({ field: "requestChallenge" }));
      // Second call: loginByContext with SecurePassword authType
      expect(mockRequestChallenge).toHaveBeenNthCalledWith(2,
        expect.objectContaining({
          field: "loginByContext",
          variables: expect.objectContaining({
            input: expect.objectContaining({ authType: "SECURE_PASSWORD" }),
          }),
        }),
      );
    });
  });

  describe("loginByContext()", () => {
    it("uses default enum values PC_WEB / PASSWORD when context omitted", async () => {
      vi.mocked(transport.execute).mockResolvedValue({
        loginByContext: { success: true, sessionKey: "sk_ctx" },
      });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      await user.loginByContext("admin", "x").catch(() => {});

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          field: "loginByContext",
          variables: expect.objectContaining({
            input: expect.objectContaining({
              loginFrom: "PC_WEB",
              authType: "PASSWORD",
            }),
          }),
        }),
      );
    });

    it("passes explicit loginFrom/authType when provided", async () => {
      vi.mocked(transport.execute).mockResolvedValue({
        loginByContext: { success: true, sessionKey: "sk_ctx" },
      });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      await user.loginByContext("admin", "x", {
        loginFrom: "APP",
        authType: "SMS_CODE",
      }).catch(() => {});

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            input: expect.objectContaining({
              loginFrom: "APP",
              authType: "SMS_CODE",
            }),
          }),
        }),
      );
    });
  });

  describe("ping()", () => {
    it("sends mutation type (fix: was query)", async () => {
      vi.mocked(transport.execute).mockResolvedValue({
        ping: { success: true, isAuthenticated: false },
      });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      await user.ping();

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ field: "ping", type: "mutation" }),
      );
    });

    it("returns null on error (swallowed)", async () => {
      vi.mocked(transport.execute).mockRejectedValue(new Error("network"));
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      const result = await user.ping();

      expect(result).toBeNull();
    });
  });

  describe("logout()", () => {
    it("sends mutation type when authenticated", async () => {
      vi.mocked(transport.execute).mockResolvedValue({
        logout: { success: true },
      });
      storage.setItem("test", JSON.stringify({ sessionKey: "sk_abc" }));
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      user.restore();

      await user.logout();

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ field: "logout", type: "mutation" }),
      );
    });

    it("clears local state even if transport fails", async () => {
      vi.mocked(transport.execute).mockRejectedValue(new Error("network"));
      storage.setItem("test", JSON.stringify({ sessionKey: "sk_abc" }));
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      user.restore();

      await user.logout();

      expect(user.isAuthenticated).toBe(false);
      expect(user.sessionKey).toBeNull();
    });

    it("skips transport call if not authenticated", async () => {
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      await user.logout();

      expect(transport.execute).not.toHaveBeenCalled();
    });
  });

  describe("query() and mutate()", () => {
    it("query() sends type:query", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ data: "ok" });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      await user.query("getUsers");

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ field: "getUsers", type: "query" }),
      );
    });

    it("mutate() sends type:mutation", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ data: "ok" });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      await user.mutate("deleteUser", { id: 1 });

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ field: "deleteUser", type: "mutation" }),
      );
    });

    it("query() passes signal when provided", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ data: "ok" });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      const ac = new AbortController();

      await user.query("getUsers", {}, { signal: ac.signal });

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ signal: ac.signal }),
      );
    });
  });

  describe("Use() proxy", () => {
    it("passes selectionMap to proxy when configured", async () => {
      const selMap = { merchantUserInfo: "pageInfo { } nodes { id } totalCount" };
      vi.mocked(transport.execute).mockResolvedValue({ ok: true });
      const user = new DomainClientUser({
        transport,
        storage,
        storageKey: "test",
        selectionMap: selMap,
      });

      const api = user.Use<{ merchantUserInfo: (args: unknown) => Promise<unknown> }>();
      await api.merchantUserInfo?.({ first: 10 });

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          field: "merchantUserInfo",
          selection: "pageInfo { } nodes { id } totalCount",
        }),
      );
    });

    it("passes variableTypesMap to proxy when configured", async () => {
      const vtMap = { rankings_Execute: { request: "GetRankingsReqDtoInput!" } };
      vi.mocked(transport.execute).mockResolvedValue({ ok: true });
      const user = new DomainClientUser({
        transport,
        storage,
        storageKey: "test",
        variableTypesMap: vtMap,
      });

      const api = user.Use<{ rankings_Execute: (args: unknown) => Promise<unknown> }>();
      await api.rankings_Execute?.({ request: { id: 1 } });

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          field: "rankings_Execute",
          variableTypes: { request: "GetRankingsReqDtoInput!" },
        }),
      );
    });

    it("handles Use() without selectionMap", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ ok: true });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      const api = user.Use<{ getUsers: (args: unknown) => Promise<unknown> }>();
      await api.getUsers?.({});

      expect(transport.execute).toHaveBeenCalledWith(
        expect.not.objectContaining({ selection: expect.anything() }),
      );
    });

    it("classifies loginByPassword as mutation via explicitMutations", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ ok: true });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      const api = user.Use<{ loginByPassword: (args: unknown) => Promise<unknown> }>();
      await api.loginByPassword?.({ userName: "admin", password: "s" });

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ field: "loginByPassword", type: "mutation" }),
      );
    });

    it("classifies getUser as query", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ ok: true });
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });

      const api = user.Use<{ getUsers: (args: unknown) => Promise<unknown> }>();
      await api.getUsers?.({});

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ field: "getUsers", type: "query" }),
      );
    });

    // V1.0.11（G16 根治）：operationKinds 透传 + explicitMutations 合并语义（M7）
    it("passes operationKinds to proxy when configured（Execute 字段按权威映射判 query）", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ ok: true });
      const user = new DomainClientUser({
        transport,
        storage,
        storageKey: "test",
        operationKinds: { removeBuddy_Execute: "query" },
      });

      const api = user.Use<{ removeBuddy_Execute: (args: unknown) => Promise<unknown> }>();
      await api.removeBuddy_Execute?.({ buddyId: 1 });

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          field: "removeBuddy_Execute",
          type: "query",
        }),
      );
    });

    it("explicitMutations 合并语义：消费端配置 ∪ 内置 EXPLICIT_MUTATIONS（并集兜底）", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ ok: true });
      const user = new DomainClientUser({
        transport,
        storage,
        storageKey: "test",
        explicitMutations: new Set(["myCustomOp"]),
      });

      const api = user.Use<{
        myCustomOp: (args: unknown) => Promise<unknown>;
        loginByPassword: (args: unknown) => Promise<unknown>;
      }>();
      // 消费端配置字段（非前缀）→ mutation（经合并）
      await api.myCustomOp?.({});
      // 内置登录字段（operationKinds 未配置）→ 仍 mutation（EXPLICIT_MUTATIONS ∪ 消费端）
      await api.loginByPassword?.({ userName: "admin", password: "s" });

      expect(transport.execute).toHaveBeenNthCalledWith(1,
        expect.objectContaining({ field: "myCustomOp", type: "mutation" }));
      expect(transport.execute).toHaveBeenNthCalledWith(2,
        expect.objectContaining({ field: "loginByPassword", type: "mutation" }));
    });

    it("suppressHeuristicWarning 透传到 ServiceProxy（配置可接受，不改变判定）", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ ok: true });
      const user = new DomainClientUser({
        transport,
        storage,
        storageKey: "test",
        suppressHeuristicWarning: true,
      });

      const api = user.Use<{ createUser: (args: unknown) => Promise<unknown> }>();
      await api.createUser?.({ name: "test" });

      expect(transport.execute).toHaveBeenCalledWith(
        expect.objectContaining({ field: "createUser", type: "mutation" }),
      );
    });
  });

  // ── V1.0.12: 外部 IdP 登录（JWT 会话）──

  describe("V1.0.12 外部 IdP 登录（JWT 会话）", () => {
    const extLoginResult = {
      accessToken: "at1",
      refreshToken: "rt1",
      tokenType: "Bearer",
      expiresIn: 7200,
    };

    describe("M1 loginByExternal wire casing", () => {
      it("正路径: 成功建立 externalSession 并持久化（4 字段 / isAuthenticated / sessionKey=null）", async () => {
        const extLogin = vi.fn(async () => ({ ...extLoginResult }));
        transport.loginByExternal = extLogin;
        transport.refreshToken = vi.fn(async () => ({
          accessToken: "at2",
          refreshToken: "rt2",
          tokenType: "Bearer",
          expiresIn: 3600,
        }));

        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        const result = await user.loginByExternal("wechat_oauth", {
          code: "c1",
          channel_id: "w",
        });

        // 返回 ExternalLoginResult 严格 4 字段（SDK 对外契约，N2: 无 userName/displayName）
        expect(result).toEqual(extLoginResult);
        expect(user.externalSession?.accessToken).toBe("at1");
        expect(user.isAuthenticated).toBe(true);
        expect(user.sessionKey).toBeNull();
        expect(user.userName).toBeNull();
        expect(user.displayName).toBeNull();
        // 通道调用契约
        expect(extLogin).toHaveBeenCalledWith(
          expect.objectContaining({
            channelType: "wechat_oauth",
            parameters: expect.objectContaining({ code: "c1", channel_id: "w" }),
          }),
        );
        // 持久化：externalSession 对象 + expiresAt 为 > now 的 unix ms 数字
        const raw = storage.getItem("test");
        expect(raw).not.toBeNull();
        const persisted = JSON.parse(raw as string);
        expect(persisted.externalSession).toEqual(
          expect.objectContaining({ accessToken: "at1", refreshToken: "rt1" }),
        );
        expect(typeof persisted.externalSession.expiresAt).toBe("number");
        expect(persisted.externalSession.expiresAt).toBeGreaterThan(Date.now());
        expect(persisted.sessionKey).toBeNull();
      });

      it("负路径: Transport 返回未归一原始 snake 对象（缺 camelCase accessToken，契约违约）→ JWT_SESSION_INVALID 且不写 storage", async () => {
        // 模拟自定义 Transport 绕过 RestTransport.parseTokenResponse 直接返回原始 wire 对象（accessToken undefined）→ 守卫显式失败
        transport.loginByExternal = vi.fn(
          async (): Promise<ExternalLoginResult> =>
            ({ access_token: "x" } as unknown as ExternalLoginResult),
        );

        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(
          user.loginByExternal("wechat_oauth", { code: "c1" }),
        ).rejects.toMatchObject({ code: "JWT_SESSION_INVALID" });

        expect(storage.setItem).not.toHaveBeenCalled();
        expect(storage.getItem("test")).toBeNull();
        expect(user.isAuthenticated).toBe(false);
        expect(user.externalSession).toBeNull();
      });
    });

    describe("M2 restore 双形态", () => {
      it("(a) 旧格式 sessionKey 分支恢复", () => {
        storage.setItem("test", JSON.stringify({ sessionKey: "sk1", userName: "u" }));
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        expect(user.restore()).toBe(true);
        expect(user.sessionKey).toBe("sk1");
        expect(user.isAuthenticated).toBe(true);
        expect(user.userName).toBe("u");
        expect(user.externalSession).toBeNull();
      });

      it("(b) externalSession 分支恢复 + userName/displayName null（N2）", () => {
        storage.setItem(
          "test",
          JSON.stringify({
            sessionKey: null,
            userName: null,
            displayName: null,
            externalSession: {
              accessToken: "at1",
              refreshToken: "rt1",
              expiresAt: 1234567890,
            },
          }),
        );
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        expect(user.restore()).toBe(true);
        expect(user.externalSession).toEqual({
          accessToken: "at1",
          refreshToken: "rt1",
          expiresAt: 1234567890,
        });
        expect(user.isAuthenticated).toBe(true);
        expect(user.userName).toBeNull();
        expect(user.displayName).toBeNull();
        expect(user.sessionKey).toBeNull();
      });

      it("(c) 两分支互斥: sessionKey 优先（同时含两者走 sessionKey 分支）", () => {
        storage.setItem(
          "test",
          JSON.stringify({
            sessionKey: "sk1",
            userName: "u",
            externalSession: {
              accessToken: "at1",
              refreshToken: "rt1",
              expiresAt: 1,
            },
          }),
        );
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        expect(user.restore()).toBe(true);
        expect(user.sessionKey).toBe("sk1");
        expect(user.userName).toBe("u");
        expect(user.externalSession).toBeNull();
      });
    });

    describe("M3 前置守卫（INVALID_ARGUMENT）", () => {
      it("channelType 空 → INVALID_ARGUMENT 且 loginByExternal mock 未被调", async () => {
        const extLogin = vi.fn(async () => ({ ...extLoginResult }));
        transport.loginByExternal = extLogin;
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(
          user.loginByExternal("", { code: "c1" }),
        ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
        expect(extLogin).not.toHaveBeenCalled();
        expect(storage.setItem).not.toHaveBeenCalled();
      });

      it("parameters 缺 code → INVALID_ARGUMENT（不送服务端）", async () => {
        const extLogin = vi.fn(async () => ({ ...extLoginResult }));
        transport.loginByExternal = extLogin;
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(
          user.loginByExternal("wechat_oauth", {}),
        ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
        expect(extLogin).not.toHaveBeenCalled();
      });
    });

    describe("M4 无能力守卫（EXTERNAL_LOGIN_FAILED）", () => {
      it("transport 无 loginByExternal/refreshToken 且未注入 externalLoginTransport → 抛 EXTERNAL_LOGIN_FAILED", async () => {
        // createMockTransport 仅注册 execute（无外部登录/刷新能力）+ 显式 memoryStorage
        const plainTransport: Transport = { execute: vi.fn() };
        const user = new DomainClientUser({
          transport: plainTransport,
          storage: createMockStorage(),
          storageKey: "k",
        });

        const error = await user
          .loginByExternal("wechat_oauth", { code: "c1" })
          .catch((e: unknown) => e);
        expect(error).toBeInstanceOf(DomainClientError);
        expect((error as DomainClientError).code).toBe("EXTERNAL_LOGIN_FAILED");
        expect(plainTransport.execute).not.toHaveBeenCalled();
      });
    });

    describe("M5 refreshJwt", () => {
      it("(a) 成功: 调 refreshToken({refreshToken}) → 更新 externalSession + persist", async () => {
        const extRefresh = vi.fn(async () => ({
          accessToken: "at2",
          refreshToken: "rt2",
          tokenType: "Bearer",
          expiresIn: 3600,
        }));
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        transport.refreshToken = extRefresh;
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });

        const result = await user.refreshJwt();

        expect(extRefresh).toHaveBeenCalledWith(
          expect.objectContaining({ refreshToken: "rt1" }),
        );
        expect(result.accessToken).toBe("at2");
        expect(user.externalSession).toEqual(
          expect.objectContaining({ accessToken: "at2", refreshToken: "rt2" }),
        );
        expect(user.externalSession?.expiresAt).toBeGreaterThan(Date.now());
        const persisted = JSON.parse(storage.getItem("test") as string);
        expect(persisted.externalSession.accessToken).toBe("at2");
      });

      it("(b) 无 externalSession → JWT_SESSION_INVALID", async () => {
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(user.refreshJwt()).rejects.toMatchObject({
          code: "JWT_SESSION_INVALID",
        });
      });

      it("(c) transport 有 loginByExternal 但无 refreshToken 能力 → EXTERNAL_LOGIN_FAILED", async () => {
        // 仅注册 loginByExternal（不注册 refreshToken）
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });

        await expect(user.refreshJwt()).rejects.toMatchObject({
          code: "EXTERNAL_LOGIN_FAILED",
        });
      });

      it("(d) JWT_SESSION_INVALID 失败 → 清 externalSession + persist（Oracle 代码审核 M1：防死循环）", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        transport.refreshToken = vi.fn(async () => {
          throw new DomainClientError(
            "External session expired — refresh token is invalid or revoked. Please re-authenticate.",
            "JWT_SESSION_INVALID",
          );
        });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });
        expect(user.externalSession).not.toBeNull();

        await expect(user.refreshJwt()).rejects.toMatchObject({
          code: "JWT_SESSION_INVALID",
        });

        // 强制重登语义：会话已清 + 持久化已清
        expect(user.externalSession).toBeNull();
        expect(user.isAuthenticated).toBe(false);
        const persisted = storage.getItem("test");
        expect(persisted).toBeNull();
      });

      it("(d2) 响应缺 accessToken（当归一后仍缺）→ JWT_SESSION_INVALID 且清会话（code-reviewer 重要-1）", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        transport.refreshToken = vi.fn(async () =>
          ({ refreshToken: "rt2", tokenType: "Bearer", expiresIn: 3600 } as unknown as ExternalLoginResult));
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });
        expect(user.externalSession).not.toBeNull();

        await expect(user.refreshJwt()).rejects.toMatchObject({
          code: "JWT_SESSION_INVALID",
        });

        // 不得持久化损坏会话；走既有 catch 清会话分支
        expect(user.externalSession).toBeNull();
        expect(user.isAuthenticated).toBe(false);
        expect(storage.getItem("test")).toBeNull();
      });

      it("(e) NETWORK_ERROR 失败 → externalSession 保留（S4 语义：瞬态失败不清会话）", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        transport.refreshToken = vi.fn(async () => {
          throw new DomainClientError("Network error", "NETWORK_ERROR");
        });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });

        await expect(user.refreshJwt()).rejects.toMatchObject({
          code: "NETWORK_ERROR",
        });

        // 网络瞬态失败：会话保留（access 仍可用至过期）
        expect(user.externalSession).toEqual(
          expect.objectContaining({ accessToken: "at1", refreshToken: "rt1" }),
        );
        expect(storage.getItem("test")).not.toBeNull();
      });
    });

    describe("N3 形态切换互斥（至多一个非 null）", () => {
      it("(a) loginByContext 成功后 loginByExternal → sessionKey 清 null、externalSession 已设、storage 无 sessionKey 值", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        vi.mocked(transport.execute).mockResolvedValue({
          loginByContext: { success: true, sessionKey: "sk_ctx", userName: "u" },
        });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await user.loginByContext("admin", "x");
        expect(user.sessionKey).toBe("sk_ctx");

        await user.loginByExternal("wechat_oauth", { code: "c1" });

        expect(user.sessionKey).toBeNull();
        expect(user.externalSession?.accessToken).toBe("at1");
        expect(user.isAuthenticated).toBe(true);
        const persisted = JSON.parse(storage.getItem("test") as string);
        expect(persisted.sessionKey).toBeNull();
        expect(persisted.externalSession?.accessToken).toBe("at1");
        // 重新 restore 仍走 externalSession 分支（sessionKey 分支不会误命中）
        const fresh = new DomainClientUser({ transport, storage, storageKey: "test" });
        expect(fresh.restore()).toBe(true);
        expect(fresh.sessionKey).toBeNull();
        expect(fresh.externalSession?.accessToken).toBe("at1");
      });

      it("(b) loginByExternal 成功后 loginByContext → externalSession 清 null", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });
        expect(user.externalSession?.accessToken).toBe("at1");

        vi.mocked(transport.execute).mockResolvedValue({
          loginByContext: { success: true, sessionKey: "sk_ctx" },
        });
        await user.loginByContext("admin", "x");

        expect(user.externalSession).toBeNull();
        expect(user.sessionKey).toBe("sk_ctx");
        expect(user.isAuthenticated).toBe(true);
      });

      it("(b2) loginByExternal 成功后 loginByPassword（loginAs 明文路径）→ externalSession 清 null", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        const user = new DomainClientUser({
          transport,
          storage,
          storageKey: "test",
          useSecureLogin: false,
        });
        await user.loginByExternal("wechat_oauth", { code: "c1" });

        vi.mocked(transport.execute).mockResolvedValue({
          loginByPassword: { success: true, sessionKey: "sk_pw" },
        });
        await user.loginAs("admin", "secret");

        expect(user.externalSession).toBeNull();
        expect(user.sessionKey).toBe("sk_pw");
        expect(user.isAuthenticated).toBe(true);
      });
    });

    describe("M6 Bearer 透传（JWT 会话）", () => {
      it("loginByExternal 后 query() 携带 bearerToken", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        vi.mocked(transport.execute).mockResolvedValue({ data: "ok" });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });

        await user.query("getX");

        expect(transport.execute).toHaveBeenCalledWith(
          expect.objectContaining({ field: "getX", bearerToken: "at1" }),
        );
      });

      it("restore() 恢复 externalSession 后 query() 携带 bearerToken", async () => {
        storage.setItem(
          "test",
          JSON.stringify({
            externalSession: { accessToken: "at1", refreshToken: "rt1", expiresAt: 1234567890 },
          }),
        );
        vi.mocked(transport.execute).mockResolvedValue({ data: "ok" });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        expect(user.restore()).toBe(true);

        await user.query("getX");

        expect(transport.execute).toHaveBeenCalledWith(
          expect.objectContaining({ field: "getX", bearerToken: "at1" }),
        );
      });

      it("Use<T>() ServiceProxy 透传 bearerToken", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        vi.mocked(transport.execute).mockResolvedValue({ getUser: { id: 1 } });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });

        const api = user.Use<{ getUser: (args: unknown) => Promise<unknown> }>();
        await api.getUser?.({ id: 1 });

        expect(transport.execute).toHaveBeenCalledWith(
          expect.objectContaining({ field: "getUser", bearerToken: "at1" }),
        );
      });

      it("logout() 携带 bearerToken 且清 externalSession", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        vi.mocked(transport.execute).mockResolvedValue({ logout: { success: true } });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });

        await user.logout();

        expect(transport.execute).toHaveBeenCalledWith(
          expect.objectContaining({ field: "logout", bearerToken: "at1" }),
        );
        expect(user.externalSession).toBeNull();
        expect(user.sessionKey).toBeNull();
        expect(user.isAuthenticated).toBe(false);
      });
    });

    describe("logout / clearLocalState（M4 配套）", () => {
      it("loginByExternal 后 logout() → externalSession 清空 + storage.removeItem 被调", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        vi.mocked(transport.execute).mockResolvedValue({ logout: { success: true } });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });
        expect(storage.getItem("test")).not.toBeNull();

        await user.logout();

        expect(user.externalSession).toBeNull();
        expect(user.isAuthenticated).toBe(false);
        expect(user.userName).toBeNull();
        expect(user.displayName).toBeNull();
        expect(storage.removeItem).toHaveBeenCalledWith("test");
        expect(storage.getItem("test")).toBeNull();
      });

      it("clearLocalState 后全字段复位为空闲态", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        vi.mocked(transport.execute).mockResolvedValue({ logout: { success: true } });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });
        await user.loginByExternal("wechat_oauth", { code: "c1" });

        await user.logout();

        expect({
          externalSession: user.externalSession,
          sessionKey: user.sessionKey,
          isAuthenticated: user.isAuthenticated,
        }).toEqual({
          externalSession: null,
          sessionKey: null,
          isAuthenticated: false,
        });
      });
    });

    // Oracle 代码审核 S3：N3 互斥未覆盖 loginBySms 路径
    describe("N3 补全：loginBySms 形态互斥", () => {
      it("loginByExternal 成功后 loginBySms → externalSession 清 null", async () => {
        transport.loginByExternal = vi.fn(async () => ({ ...extLoginResult }));
        vi.mocked(transport.execute).mockResolvedValue({
          loginBySms: { success: true, sessionKey: "sk_sms", userName: "u2" },
        });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await user.loginByExternal("wechat_oauth", { code: "c1" });
        expect(user.externalSession).not.toBeNull();

        await user.loginBySms("13800138000", "123456");

        expect(user.externalSession).toBeNull();
        expect(user.sessionKey).toBe("sk_sms");
        const persisted = JSON.parse(storage.getItem("test") as string);
        expect(persisted.externalSession).toBeNull();
        expect(persisted.sessionKey).toBe("sk_sms");
      });
    });

    // Oracle 代码审核 S4：loginByExternal 不经 ServiceProxy 启发式/transport.execute
    describe("M8 补全：loginByExternal 专走 REST 能力通道（不经 ServiceProxy 启发式）", () => {
      it("user.loginByExternal() 调用的是专用通道能力方法，而非 transport.execute（启发式路由）", async () => {
        const extLogin = vi.fn(async () => ({ ...extLoginResult }));
        transport.loginByExternal = extLogin;
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await user.loginByExternal("wechat_oauth", { code: "c1" });

        // 专走 RestTransport.loginByExternal 能力方法（P3 能力即注册）
        expect(extLogin).toHaveBeenCalledTimes(1);
        expect(extLogin).toHaveBeenCalledWith(
          expect.objectContaining({ channelType: "wechat_oauth", parameters: { code: "c1" } }),
        );
        // 不经 transport.execute（ServiceProxy 字段启发式/isMutation 路由——该路径会被误判为 GraphQL mutation）
        expect(transport.execute).not.toHaveBeenCalled();
      });
    });

    // ── V1.1.0: SmsCode 门禁流（缺口①）──
    describe("V1.1.0 SmsCode 门禁流（issueChaptcha/sendSmsCode/loginBySmsCode）", () => {
      it("守卫：无 REST 能力（refreshToken 未注册）→ EXTERNAL_LOGIN_FAILED（fail-closed 不静默发错请求）", async () => {
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(user.issueChaptcha()).rejects.toMatchObject({ code: "EXTERNAL_LOGIN_FAILED" });
        await expect(user.sendSmsCode("13800138000", "ch1", "abc")).rejects.toMatchObject({ code: "EXTERNAL_LOGIN_FAILED" });
        await expect(user.loginBySmsCode("13800138000", "123456")).rejects.toMatchObject({ code: "EXTERNAL_LOGIN_FAILED" });
        expect(transport.execute).not.toHaveBeenCalled();
      });

      it("issueChaptcha 正路径：execute field auth/sms/chaptcha + 空 variables（取题 body {}）", async () => {
        (transport as Transport).refreshToken = vi.fn();
        vi.mocked(transport.execute).mockResolvedValue({ challengeId: "ch1", payload: "<svg/>", ttlSeconds: 300 });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        const result = await user.issueChaptcha();

        expect(transport.execute).toHaveBeenCalledWith(
          expect.objectContaining({ field: "auth/sms/chaptcha", type: "mutation", variables: {} }),
        );
        expect(result).toEqual({ challengeId: "ch1", payload: "<svg/>", ttlSeconds: 300 });
      });

      it("sendSmsCode 组串内化：SDK 拼 {challengeId}:{answer}，wire 键 chaptcha（非 captcha）", async () => {
        (transport as Transport).refreshToken = vi.fn();
        vi.mocked(transport.execute).mockResolvedValue({ sent: true, retryAfterSeconds: 60 });
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        const result = await user.sendSmsCode("13800138000", "ch1", "Ab3");

        expect(transport.execute).toHaveBeenCalledWith(
          expect.objectContaining({
            field: "auth/sms/send-code",
            variables: { mobile: "13800138000", chaptcha: "ch1:Ab3" },
          }),
        );
        expect(result).toEqual({ sent: true, retryAfterSeconds: 60 });
      });

      it("sendSmsCode 缺参 → INVALID_ARGUMENT（守卫不送服务端）", async () => {
        (transport as Transport).refreshToken = vi.fn();
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(user.sendSmsCode("", "ch1", "ab")).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
        await expect(user.sendSmsCode("13800138000", "", "ab")).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
        expect(transport.execute).not.toHaveBeenCalled();
      });

      it("loginBySmsCode：泛型返回 DMP IdentitySession + 不持久化 SDK 会话（P1-4 契约归属）", async () => {
        (transport as Transport).refreshToken = vi.fn();
        interface DmpIdentitySession { assurance: string; channelType: string; nextAction?: string }
        vi.mocked(transport.execute).mockResolvedValue({
          assurance: "sms", channelType: "sms", nextAction: "open_vip",
        } satisfies DmpIdentitySession);
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        const session = await user.loginBySmsCode<DmpIdentitySession>("13800138000", "123456");

        expect(transport.execute).toHaveBeenCalledWith(
          expect.objectContaining({ field: "auth/sms/login", variables: { mobile: "13800138000", code: "123456" } }),
        );
        expect(session.assurance).toBe("sms");
        expect(session.nextAction).toBe("open_vip");
        // 不持久化：isAuthenticated 保持 false、无会话键、storage 零写入
        expect(user.isAuthenticated).toBe(false);
        expect(user.sessionKey).toBeNull();
        expect(user.externalSession).toBeNull();
        expect(storage.getItem("test")).toBeNull();
        // 与旧 loginBySms（GraphQL mutation）区别：本方法不触发 loginBySms 字段透传
        expect(vi.mocked(transport.execute).mock.calls[0][0].field).toBe("auth/sms/login");
      });
    });

    // ── V1.1.0: 票据族三端点（缺口②③④）──
    describe("V1.1.0 票据族（loginByTicket/redeemTicket/exchangeTicket）", () => {
      it("loginByTicket 正路径：调用能力方法 {ticket, channelId} → 建立 externalSession + persist（与 loginByExternal 同型）", async () => {
        const loginByTicket = vi.fn(async () => ({ ...extLoginResult }));
        (transport as Transport).loginByTicket = loginByTicket;
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        const result = await user.loginByTicket("t-1", "wechat_event");

        expect(loginByTicket).toHaveBeenCalledWith(
          expect.objectContaining({ ticket: "t-1", channelId: "wechat_event" }),
        );
        expect(result.accessToken).toBe(extLoginResult.accessToken);
        expect(user.isAuthenticated).toBe(true);
        expect(user.externalSession?.accessToken).toBe(extLoginResult.accessToken);
        expect(user.sessionKey).toBeNull();
        const persisted = JSON.parse(storage.getItem("test") as string);
        expect(persisted.externalSession.accessToken).toBe(extLoginResult.accessToken);
        expect(typeof persisted.externalSession.expiresAt).toBe("number");
      });

      it("loginByTicket 无通道能力 → EXTERNAL_LOGIN_FAILED（GraphQL transport 下守卫）", async () => {
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(user.loginByTicket("t-1")).rejects.toMatchObject({ code: "EXTERNAL_LOGIN_FAILED" });
        expect(user.isAuthenticated).toBe(false);
      });

      it("loginByTicket 响应缺 accessToken → JWT_SESSION_INVALID 且不建档", async () => {
        (transport as Transport).loginByTicket = vi.fn(
          async () => ({ access_token: "x" } as unknown as ExternalLoginResult),
        );
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(user.loginByTicket("t-1")).rejects.toMatchObject({ code: "JWT_SESSION_INVALID" });
        expect(user.externalSession).toBeNull();
        expect(user.isAuthenticated).toBe(false);
      });

      it("redeemTicket：返回 FederatedTicketPayload 明文 + 不触碰会话（不建会话不发 token 语义）", async () => {
        const redeemTicket = vi.fn(async () => ({
          provider: "wechat", channelType: "wechat_event", channelId: "wx123",
          externalUserId: "openid-1", jti: "j1", extensions: { scene: "menu" },
        }));
        (transport as Transport).redeemTicket = redeemTicket;
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        const payload = await user.redeemTicket("t-1");

        expect(redeemTicket).toHaveBeenCalledWith(expect.objectContaining({ ticket: "t-1" }));
        expect(payload.externalUserId).toBe("openid-1");
        expect(payload.extensions).toEqual({ scene: "menu" });
        expect(user.isAuthenticated).toBe(false);
        expect(user.externalSession).toBeNull();
        expect(storage.getItem("test")).toBeNull();
      });

      it("exchangeTicket：调用能力方法 {ticket, codeVerifier, appId, state} → 建立 externalSession", async () => {
        const exchangeTicket = vi.fn(async () => ({ ...extLoginResult }));
        (transport as Transport).exchangeTicket = exchangeTicket;
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        const result = await user.exchangeTicket("t-1", "verifier-43chars", "app-1", "state-9");

        expect(exchangeTicket).toHaveBeenCalledWith(
          expect.objectContaining({ ticket: "t-1", codeVerifier: "verifier-43chars", appId: "app-1", state: "state-9" }),
        );
        expect(result.accessToken).toBe(extLoginResult.accessToken);
        expect(user.externalSession?.accessToken).toBe(extLoginResult.accessToken);
        expect(user.sessionKey).toBeNull();
      });

      it("exchangeTicket 无通道能力 → EXTERNAL_LOGIN_FAILED", async () => {
        const user = new DomainClientUser({ transport, storage, storageKey: "test" });

        await expect(user.exchangeTicket("t-1", "v", "a")).rejects.toMatchObject({ code: "EXTERNAL_LOGIN_FAILED" });
      });
    });
  });

  describe("v4.10.185 C-33: host convenience methods accept TkwfCallOptions", () => {
    it("query/mutate forward logical call options", async () => {
      vi.mocked(transport.execute).mockResolvedValue({ ok: true } as never);
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      const ac = new AbortController();
      const options = {
        signal: ac.signal,
        timeoutMs: 1500,
        tenantId: "t1",
        idempotencyKey: "k1",
      };

      await user.query("items", {}, options);
      expect(transport.execute).toHaveBeenLastCalledWith(expect.objectContaining({
        field: "items",
        type: "query",
        signal: ac.signal,
        timeoutMs: 1500,
        tenantId: "t1",
        idempotencyKey: "k1",
      }));

      await user.mutate("save", { id: 1 }, options);
      expect(transport.execute).toHaveBeenLastCalledWith(expect.objectContaining({
        field: "save",
        type: "mutation",
        signal: ac.signal,
        timeoutMs: 1500,
        tenantId: "t1",
        idempotencyKey: "k1",
      }));
    });

    it("logout/ping forward call options", async () => {
      vi.mocked(transport.execute).mockResolvedValue({
        logout: { success: true },
        ping: { success: true, isAuthenticated: true },
      } as never);
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      user.sessionKey = "sk";
      user.isAuthenticated = true;
      const options = { timeoutMs: 2500, tenantId: null, idempotencyKey: "idem" };

      await user.logout(false, options);
      expect(transport.execute).toHaveBeenLastCalledWith(expect.objectContaining({
        field: "logout",
        timeoutMs: 2500,
        tenantId: null,
        idempotencyKey: "idem",
      }));

      await user.ping(options);
      expect(transport.execute).toHaveBeenLastCalledWith(expect.objectContaining({
        field: "ping",
        timeoutMs: 2500,
        tenantId: null,
        idempotencyKey: "idem",
      }));
    });

    it("capability calls forward callOptions object (no signal top-level)", async () => {
      const loginByTicket = vi.fn(async () => ({
        accessToken: "at1",
        refreshToken: "rt1",
        tokenType: "Bearer",
        expiresIn: 3600,
      }));
      (transport as Transport).loginByTicket = loginByTicket;
      const user = new DomainClientUser({ transport, storage, storageKey: "test" });
      const options = { timeoutMs: 500, tenantId: "t2", idempotencyKey: "cap" };

      await user.loginByTicket("t-1", "wechat", options);

      expect(loginByTicket).toHaveBeenCalledWith(expect.objectContaining({
        ticket: "t-1",
        channelId: "wechat",
        callOptions: options,
      }));
    });

    it("loginAs secure default path forwards callOptions to both compound requests", async () => {
      const execute = vi.fn()
        .mockResolvedValueOnce({
          requestChallenge: {
            challengeToken: "Y3Q=",
            salt: "00112233445566778899aabbccddeeff",
            iterations: 1,
          },
        })
        .mockResolvedValueOnce({ loginByContext: { success: true, sessionKey: "sk" } });
      const user = new DomainClientUser({
        transport: { execute } as unknown as Transport,
        storage,
        storageKey: "test",
      });

      await user.loginAs("admin", "secret", {
        timeoutMs: 5000,
        tenantId: "tenant-1",
        idempotencyKey: "login-key",
      });

      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute.mock.calls[0][0]).toEqual(expect.objectContaining({
        field: "requestChallenge",
        tenantId: "tenant-1",
        idempotencyKey: "login-key",
      }));
      expect(execute.mock.calls[1][0]).toEqual(expect.objectContaining({
        field: "loginByContext",
        tenantId: "tenant-1",
        idempotencyKey: "login-key",
      }));
      expect((execute.mock.calls[0][0] as { timeoutMs?: number }).timeoutMs)
        .toBeGreaterThan(0);
      expect((execute.mock.calls[1][0] as { timeoutMs?: number }).timeoutMs)
        .toBeGreaterThan(0);
    });

    it("compound login caller cancel wins over expired deadline during PBKDF2", async () => {
      const execute = vi.fn()
        .mockResolvedValueOnce({
          requestChallenge: {
            challengeToken: "Y3Q=",
            salt: "00112233445566778899aabbccddeeff",
            iterations: 1,
          },
        })
        .mockResolvedValueOnce({ loginByContext: { success: true, sessionKey: "sk" } });
      const user = new DomainClientUser({
        transport: { execute } as unknown as Transport,
        storage,
        storageKey: "test",
      });
      const ac = new AbortController();
      setTimeout(() => ac.abort(), 5);
      const fakeCrypto = {
        ...AuthCrypto,
        pbkdf2: async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return new Uint8Array(32);
        },
        hmac: async () => "deadbeef",
      } as AuthCryptoApi;

      await expect(user.loginSecure("admin", "secret", { crypto: fakeCrypto }, {
        timeoutMs: 20,
        signal: ac.signal,
      })).rejects.toMatchObject({ code: "CANCELLED" });
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it("registerSecure deadline expires after slow PBKDF2 without submitting", async () => {
      const execute = vi.fn();
      const user = new DomainClientUser({
        transport: { execute } as unknown as Transport,
        storage,
        storageKey: "test",
      });
      const fakeCrypto = {
        ...AuthCrypto,
        pbkdf2: async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return new Uint8Array(32);
        },
      } as AuthCryptoApi;

      await expect(user.registerSecure("admin", "secret", {
        crypto: fakeCrypto,
        iterations: 1,
      }, { timeoutMs: 20 })).rejects.toMatchObject({ code: "TIMEOUT" });
      expect(execute).not.toHaveBeenCalled();
    });
  });
});
