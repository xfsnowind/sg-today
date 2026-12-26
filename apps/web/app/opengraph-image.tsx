import { ImageResponse } from "next/og";
import { SHARE_IMAGE } from "@/lib/page-metadata";
import { SOURCE_COUNT } from "@/lib/source-utils";

// No `runtime = "edge"`: the build then draws this once, into a file. On the
// edge a function drew it again for every app that asked.
export const alt = SHARE_IMAGE.alt;
export const size = { width: SHARE_IMAGE.width, height: SHARE_IMAGE.height };
export const contentType = SHARE_IMAGE.type;

export default function OpengraphImage() {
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
      {/* Decorative circles */}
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

      {/* Top row: logo + brand */}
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

      {/* Headline */}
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

      {/* Footer */}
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
          {`${SOURCE_COUNT} sources · Updated daily`}
        </div>
      </div>
    </div>,
    { ...size },
  );
}
