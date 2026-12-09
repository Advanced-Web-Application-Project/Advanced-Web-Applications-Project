import test from "node:test";
import assert from "node:assert/strict";
import { helsinkiDateTime } from "../src/shared/utils/helsinkiDateTime.js";
test("receipts and reservations identify the chosen autumn occurrence", () => {
  assert.match(helsinkiDateTime("2030-10-27T00:30:00Z"), /03:30 EEST$/);
  assert.match(helsinkiDateTime("2030-10-27T01:30:00Z"), /03:30 EET$/);
});
