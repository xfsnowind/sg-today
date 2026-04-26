import { ImageResponse } from "next/og";

export const size = { width: 192, height: 192 };
export const contentType = "image/png";

export default function Icon192() {
  return new ImageResponse(
    <div
      style={{
        width: 192,
        height: 192,
        background: "#ff6b35",
        borderRadius: 42,
        display: "flex",
        position: "relative",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 36,
          left: 30,
          width: 132,
          height: 30,
          background: "white",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 36,
          left: 72,
          width: 48,
          height: 126,
          background: "white",
        }}
      />
    </div>,
    { ...size },
  );
}
