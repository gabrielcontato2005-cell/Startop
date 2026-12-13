import { ImageResponse } from "next/og";

// Ícone da aba no formulário do atacado: estrela amarela no roxo da StarTop.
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
          background: "#3d0b36",
          borderRadius: 14,
          color: "#f2b705",
          fontSize: 48,
        }}
      >
        ★
      </div>
    ),
    size,
  );
}
