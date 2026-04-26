import { ImageResponse } from "next/og";

export const size = { width: 512, height: 512 };
export const contentType = "image/png";

export default function Icon512() {
  return new ImageResponse(
    <div
      style={{
        width: 512,
        height: 512,
        background: "#ff6b35",
        borderRadius: 112,
        display: "flex",
        position: "relative",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 96,
          left: 80,
          width: 352,
          height: 80,
          background: "white",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 96,
          left: 192,
          width: 128,
          height: 336,
          background: "white",
        }}
      />
    </div>,
    { ...size },
  );
}
