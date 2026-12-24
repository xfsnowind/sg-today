// The share image of every page, and the only one. It stays although it is a copy of
// opengraph-image.tsx (WEB-09, checked 2026-12-25): the pages under [locale] set
// `openGraph` without an image, and Next then drops the one it would inherit, so none
// of them has an og:image. Without this file they would have no twitter:image either.
import { ImageResponse } from "next/og";

export const runtime = "edge";
export const alt = "SG Today — Things to Do in Singapore Today";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function TwitterImage() {
  return new ImageResponse(
    <div
      style={{
        width: 1200,
        height: 630,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 80,
        background: "linear-gradient(135deg, #ff6b35 0%, #ff8f4a 50%, #ffb47a 100%)",
        fontFamily: "system-ui, -apple-system, sans-serif",
        position: "relative",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: -120,
          right: -120,
          width: 360,
          height: 360,
          borderRadius: 360,
          background: "rgba(255, 255, 255, 0.12)",
        }}
      />
      <div
        style={{
          position: "absolute",
          bottom: -160,
          left: -100,
          width: 420,
          height: 420,
          borderRadius: 420,
          background: "rgba(255, 255, 255, 0.08)",
        }}
      />

      <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
        <div
          style={{
            width: 96,
            height: 96,
            background: "white",
            borderRadius: 22,
            display: "flex",
            position: "relative",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 18,
              left: 15,
              width: 66,
              height: 15,
              background: "#ff6b35",
            }}
          />
          <div
            style={{
              position: "absolute",
              top: 18,
              left: 36,
              width: 24,
              height: 63,
              background: "#ff6b35",
            }}
          />
        </div>
        <div
          style={{
            fontSize: 56,
            fontWeight: 800,
            color: "white",
            letterSpacing: -1,
          }}
        >
          SG Today
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div
          style={{
            fontSize: 92,
            fontWeight: 900,
            color: "white",
            letterSpacing: -2,
            lineHeight: 1.05,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <span>Things to do</span>
          <span>in Singapore today</span>
        </div>
        <div
          style={{
            fontSize: 32,
            fontWeight: 500,
            color: "rgba(255, 255, 255, 0.92)",
            lineHeight: 1.3,
          }}
        >
          Concerts · Exhibitions · Family · Workshops
        </div>
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div
          style={{
            fontSize: 28,
            fontWeight: 600,
            color: "white",
            background: "rgba(0, 0, 0, 0.2)",
            padding: "12px 24px",
            borderRadius: 999,
          }}
        >
          sgtoday.sg
        </div>
        <div
          style={{
            fontSize: 24,
            fontWeight: 500,
            color: "rgba(255, 255, 255, 0.85)",
          }}
        >
          20+ sources · Updated daily
        </div>
      </div>
    </div>,
    { ...size },
  );
}
