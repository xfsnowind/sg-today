import { ImageResponse } from "next/og";

export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    <div
      style={{
        width: 32,
        height: 32,
        background: "#ff6b35",
        borderRadius: 7,
        display: "flex",
        position: "relative",
      }}
    >
      {/* T horizontal bar */}
      <div
        style={{
          position: "absolute",
          top: 6,
          left: 5,
          width: 22,
          height: 5,
          background: "white",
        }}
      />
      {/* T vertical stem */}
      <div
        style={{
          position: "absolute",
          top: 6,
          left: 12,
          width: 8,
          height: 21,
          background: "white",
        }}
      />
    </div>,
    { ...size },
  );
}
