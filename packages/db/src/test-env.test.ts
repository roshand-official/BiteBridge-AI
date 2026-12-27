import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveDbTestUrl } from "./test-env.js";

describe("Database Verification Test Isolation Safeguards", () => {
  it("refuses to run when TEST_DATABASE_URL is missing", () => {
    assert.throws(
      () =>
        resolveDbTestUrl({
          NODE_ENV: "development",
          DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bitebridge",
        }),
      /TEST_DATABASE_URL is required/,
    );
  });

  it("rejects NODE_ENV=production", () => {
    assert.throws(
      () =>
        resolveDbTestUrl({
          NODE_ENV: "production",
          TEST_DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bitebridge_test",
        }),
      /NODE_ENV=production/,
    );
  });

  it("rejects multi-segment paths, non-_test names, and localhost-aliased dev DB URLs", () => {
    assert.throws(
      () =>
        resolveDbTestUrl({
          NODE_ENV: "test",
          TEST_DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bitebridge/extra_test",
        }),
      /single valid database name/,
    );

    assert.throws(
      () =>
        resolveDbTestUrl({
          NODE_ENV: "test",
          TEST_DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bitebridge",
        }),
      /valid single '\*_test' database/,
    );

    assert.throws(
      () =>
        resolveDbTestUrl({
          NODE_ENV: "test",
          DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/shared_test",
          TEST_DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:5432/shared_test",
        }),
      /against the development database/,
    );
  });

  it("returns explicit valid TEST_DATABASE_URL", () => {
    const url = "postgresql://postgres:postgres@localhost:5432/bitebridge_test?schema=public";
    assert.equal(
      resolveDbTestUrl({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bitebridge",
        TEST_DATABASE_URL: url,
      }),
      url,
    );
  });
});
