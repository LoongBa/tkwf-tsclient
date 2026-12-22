/**
 * v4.10.181 (ADR163): 严格 GraphQL 十进制字面量语法。
 *
 * 单源：TS QueryBuilder / DecimalFieldOperators 与 @tkwf/tsclient-mock zod
 * 校验共用本常量；独立子路径导出（零相对依赖）使 Node ESM 运行时可直接加载。
 */
export const GRAPHQL_DECIMAL_LITERAL_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
