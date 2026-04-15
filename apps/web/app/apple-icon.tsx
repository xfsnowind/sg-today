import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    <div
      style={{
        width: 180,
        height: 180,
        background: "#ff6b35",
        borderRadius: 40,
        display: "flex",
        position: "relative",
      }}
    >
      {/* T horizontal bar */}
      <div
        style={{
          position: "absolute",
          top: 34,
          left: 28,
          width: 124,
          height: 28,
          background: "white",
        }}
      />
      {/* T vertical stem */}
      <div
        style={{
          position: "absolute",
          top: 34,
          left: 68,
          width: 44,
          height: 118,
          background: "white",
        }}
      />
    </div>,
    { ...size },
  );
}
