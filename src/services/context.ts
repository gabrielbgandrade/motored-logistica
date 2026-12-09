import type { DB } from "../db";
import type { LapymeApi } from "../lapyme/client";
import type { Bus } from "./bus";

export interface Ctx {
  db: DB;
  api: LapymeApi;
  bus: Bus;
  expandKits: boolean;
  lockTtlMs: number;
}
