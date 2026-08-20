import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Dataset, DatasetMetadata } from "./types";

const DATA_DIR = join(process.cwd(), "public", "data");

async function readJson<T>(name: string): Promise<T> {
  return JSON.parse(await readFile(join(DATA_DIR, `${name}.json`), "utf8")) as T;
}

/** Metadata only — small enough to inline into the server-rendered shell. */
export async function loadMetadata(): Promise<DatasetMetadata> {
  return readJson<DatasetMetadata>("metadata");
}

/** The whole dataset. Used by tests and any server-side rendering of detail. */
export async function loadDataset(): Promise<Dataset> {
  const [graph, movies, people, productionHouses, franchises, metadata] = await Promise.all([
    readJson<Dataset["graph"]>("graph"),
    readJson<Dataset["movies"]>("movies"),
    readJson<Dataset["people"]>("people"),
    readJson<Dataset["productionHouses"]>("production-houses"),
    readJson<Dataset["franchises"]>("franchises"),
    readJson<DatasetMetadata>("metadata"),
  ]);
  return { graph, movies, people, productionHouses, franchises, metadata };
}

/** The five files the browser fetches after first paint. */
export const CLIENT_DATA_FILES = [
  "graph", "movies", "people", "production-houses", "franchises",
] as const;
