import { beforeEach, vi } from "vitest";
import { photon } from "./photon-mock";

// Every test imports src/index.ts, which wires in the Photon resizer, so the
// WASM package must be mocked globally — it cannot load outside workerd.
vi.mock("@cf-wasm/photon", async () => (await import("./photon-mock")).photonModule);

beforeEach(() => photon.reset());
