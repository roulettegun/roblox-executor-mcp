import {
  clearCachedEmbeddingsSync,
  getCachedEmbeddingSync,
  putCachedEmbeddingsSync,
} from "../core/sqlite-cache.js";

export async function readPersistedEmbedding(key: string): Promise<number[] | undefined> {
  return getCachedEmbeddingSync(key);
}

export async function writePersistedEmbeddings(
  vectors: { key: string; embedding: number[] }[]
): Promise<void> {
  putCachedEmbeddingsSync(vectors);
}

export async function clearPersistedEmbeddings(): Promise<void> {
  clearCachedEmbeddingsSync();
}
