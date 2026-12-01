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
  //
  // `cfResized` = the `Cf-Resized` header Cloudflare Images returned, forwarded
  // to the client as proof of what happened (only the cf-image backend sets it).
  | { kind: "image"; body: Uint8Array; contentType: string; edgeCache: boolean; cfResized?: string }
  | { kind: "error"; status: number; message: string };

export interface Resizer {
  name: "photon" | "cf-image";
  // Edge-cache namespace. Distinct per backend so a switch never serves one
  // backend's stored output as the other's.
  cacheVersion: string;
  // Rewrite a request to the only variants this backend will produce. When
  // present, the edge-cache key is built from the NORMALISED job, so every URL
  // that normalises alike shares one entry. Absent = honour the request as-is
  // and key on the raw URL (Photon — that keeps its pre-#66 v3 cache valid).
  normalize?(job: ResizeJob): ResizeJob;
  resize(job: ResizeJob, fetchImpl: typeof fetch): Promise<ResizeResult>;
}
