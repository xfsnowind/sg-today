// A controllable stand-in for `@cf-wasm/photon`. The real package loads a WASM
// binary through the workers runtime's module bindings, so it cannot even be
// imported under Node — which is also why the worker had no tests before #66.

export const photon = {
  srcWidth: 1000,
  srcHeight: 500,
  decodeThrows: false,
  resizeThrows: false,
  encodeThrows: false,
  decoded: 0,
  freed: 0,
  resizeCalls: [] as [width: number, height: number, filter: number][],
  encodeCalls: [] as [format: string, quality?: number][],
  reset() {
    this.srcWidth = 1000;
    this.srcHeight = 500;
    this.decodeThrows = false;
    this.resizeThrows = false;
    this.encodeThrows = false;
    this.decoded = 0;
    this.freed = 0;
    this.resizeCalls = [];
    this.encodeCalls = [];
  },
};

export const ENCODED = {
  jpeg: new Uint8Array([0xff, 0xd8, 0x01]),
  webp: new Uint8Array([0x52, 0x49, 0x46, 0x46]),
  png: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
};

class FakeImage {
  constructor(
    private readonly w: number,
    private readonly h: number,
  ) {}
  get_width() {
    return this.w;
  }
  get_height() {
    return this.h;
  }
  private encode(format: keyof typeof ENCODED, quality?: number) {
    photon.encodeCalls.push([format, quality]);
    if (photon.encodeThrows) throw new Error("encode blew the CPU budget");
    return ENCODED[format];
  }
  get_bytes_jpeg(quality: number) {
    return this.encode("jpeg", quality);
  }
  get_bytes_webp() {
    return this.encode("webp");
  }
  get_bytes() {
    return this.encode("png");
  }
  free() {
    photon.freed++;
  }
}

export const LANCZOS3 = 5;

export const photonModule = {
  PhotonImage: {
    new_from_byteslice(_buf: Uint8Array) {
      if (photon.decodeThrows) throw new Error("unsupported image");
      photon.decoded++;
      return new FakeImage(photon.srcWidth, photon.srcHeight);
    },
  },
  resize(_img: FakeImage, width: number, height: number, filter: number) {
    photon.resizeCalls.push([width, height, filter]);
    if (photon.resizeThrows) throw new Error("resize blew the CPU budget");
    return new FakeImage(width, height);
  },
  SamplingFilter: { Lanczos3: LANCZOS3 },
};
