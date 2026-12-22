import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "../api/prisma/generated/prisma/client.js";
import { retryOnDeadlock } from "../api/utils/database/retryOnDeadlock.js";
import { ServiceError } from "../api/utils/response/response.js";

const knownError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError("test", { code, clientVersion: "test" });

// A transaction that throws `error` on its first `failures` runs, then succeeds.
const failing = (error: Error, failures: number) => {
  const transaction = async () => {
    transaction.runs++;
    if (transaction.runs <= failures) throw error;
    return `run ${transaction.runs}`;
  };
  transaction.runs = 0;
  return transaction;
};

describe("retryOnDeadlock", () => {
  it("runs a transaction that succeeds once", async () => {
    const transaction = failing(knownError("P2034"), 0);
    assert.equal(await retryOnDeadlock(transaction), "run 1");
    assert.equal(transaction.runs, 1);
  });

  it("runs the transaction again after a deadlock and returns that run's result", async () => {
    const transaction = failing(knownError("P2034"), 4);
    assert.equal(await retryOnDeadlock(transaction), "run 5");
  });

  it("gives up with 409 after 5 deadlocks", async () => {
    const transaction = failing(knownError("P2034"), Infinity);
    await assert.rejects(retryOnDeadlock(transaction),
      { name: "ServiceError", status: 409, message: /saving at the same time. Please try again/ });
    assert.equal(transaction.runs, 5);
  });

  it("passes on every other error without running the transaction again", async () => {
    // P2028: no connection in time, or the transaction took too long.
    for (const error of [knownError("P2002"), knownError("P2028"), new ServiceError("Refused", 409), new Error("bug")]) {
      const transaction = failing(error, 1);
      await assert.rejects(retryOnDeadlock(transaction), (thrown) => thrown === error);
      assert.equal(transaction.runs, 1);
    }
  });
});
