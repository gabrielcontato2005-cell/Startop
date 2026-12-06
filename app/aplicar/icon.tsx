import { ImageResponse } from "next/og";

// Ícone da aba no formulário da Ápice (o resto do sistema usa o ícone da StarTop).
export const size = { width: 64, height: 64 };
export const contentType = "image/png";

export default function Icone() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#050505",
          borderRadius: 14,
          color: "#ffffff",
          fontSize: 44,
          fontWeight: 800,
        }}
      >
        Á<span style={{ color: "#f2b705" }}>.</span>
      </div>
    ),
    size,
  );
}
