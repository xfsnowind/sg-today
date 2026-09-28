export type OutputFormat = "webp" | "jpeg" | "png";

export interface ResizeJob {
  src: string;
  width: number;
  quality: number;
  format: OutputFormat;
}

export type ResizeResult =
  // `edgeCache: false` = serve briefly and do NOT store under the 30-day key
  // (a fallback that should be retried once the cause clears).
  | { kind: "image"; body: Uint8Array; contentType: string; edgeCache: boolean }
  | { kind: "error"; status: number; message: string };

export interface Resizer {
  name: "photon" | "cf-image";
  // Edge-cache namespace. Distinct per backend so a switch never serves one
  // backend's stored output as the other's.
  cacheVersion: string;
  resize(job: ResizeJob, fetchImpl: typeof fetch): Promise<ResizeResult>;
}
