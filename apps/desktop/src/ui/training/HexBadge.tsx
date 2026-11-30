// Precision geometric linear hexagon badge (Spec §6.4):
// 42×42px default (or 20×20px mini on Overview strip), constant 1.5px visual stroke:
// locked (muted dashed), Bronze I, Silver II, Gold III, Max IV (brand teal double-ring).

import { Canvas, colorScheme } from "nsh";
import { hexTierPalette, SANS, token, type HexTierColors } from "../theme";
import { romanTier } from "./progressionLogic";

/** Tones down dark-mode Gold III brightness for visual restraint (Phase 8E §5). */
export function resolvedHexTierPalette(tier: number, unlocked: boolean, dark: boolean): HexTierColors {
  if (unlocked && dark && tier === 3) {
    return {
      stroke: "#D4A72C",
      fill: "rgba(212,167,44,0.12)",
      text: "#DFB84B",
      doubleRing: false,
    };
  }
  return hexTierPalette(tier, unlocked, dark);
}

function traceHexagon(
  cx: {
    beginPath(): void;
    moveTo(x: number, y: number): void;
    lineTo(x: number, y: number): void;
    closePath(): void;
  },
  centerX: number,
  centerY: number,
  radius: number,
) {
  cx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i - Math.PI / 2; // pointy-top hexagon
    const x = centerX + radius * Math.cos(angle);
    const y = centerY + radius * Math.sin(angle);
    if (i === 0) cx.moveTo(x, y);
    else cx.lineTo(x, y);
  }
  cx.closePath();
}

export function HexBadge(props: {
  tier: number;
  unlocked: boolean;
  hiddenLocked?: boolean;
  size?: number;
  testID?: string;
}) {
  const px = () => props.size ?? 42;
  return (
    <Canvas
      testID={props.testID}
      style={{
        width: px(),
        height: px(),
        flexShrink: 0,
      }}
      draw={(cx, size) => {
        const dark = colorScheme() === "dark";
        const unlocked = props.unlocked;
        const tier = props.tier;
        const hiddenLocked = Boolean(props.hiddenLocked);
        const colors = resolvedHexTierPalette(tier, unlocked, dark);

        const w = size.width;
        const h = size.height;
        const midX = w / 2;
        const midY = h / 2;
        const strokeW = w <= 24 ? 1.25 : 1.5;
        const outerR = Math.min(w, h) / 2 - strokeW - 1;

        cx.clearRect(0, 0, w, h);
        cx.lineJoin = "round";
        cx.lineCap = "round";

        // Outer hexagon
        traceHexagon(cx, midX, midY, outerR);
        if (unlocked && colors.fill !== "transparent") {
          cx.fillStyle = colors.fill;
          cx.fill();
        }
        cx.strokeStyle = colors.stroke;
        cx.lineWidth = strokeW;
        if (!unlocked) {
          cx.setLineDash(w <= 24 ? [2.5, 2] : [4, 3]);
        } else {
          cx.setLineDash([]);
        }
        cx.stroke();
        cx.setLineDash([]);

        // Double-ring inner hexagon for Max IV (clearly legible at 24px+, design-system §3.5 / D-11)
        if (unlocked && colors.doubleRing && outerR > 7) {
          const innerR = outerR - (w <= 24 ? 3.2 : 4.2);
          traceHexagon(cx, midX, midY, innerR);
          cx.strokeStyle = colors.stroke;
          cx.lineWidth = w <= 24 ? 1.1 : 1.25;
          cx.globalAlpha = 0.85;
          cx.stroke();
          cx.globalAlpha = 1;
        }

        // Center glyph: Roman tier for unlocked, "?" for hidden locked, faint lock silhouette for locked non-hidden (Bug #4)
        if (w >= 28) {
          if (!unlocked && !hiddenLocked) {
            const bw = Math.round(w * 0.24);
            const bh = Math.round(w * 0.19);
            const bx = midX - bw / 2;
            const by = midY - bh / 2 + 2;
            const shackleR = bw * 0.3;
            cx.strokeStyle = token("muted-foreground");
            cx.lineWidth = 1.25;
            cx.globalAlpha = 0.35;
            cx.beginPath();
            cx.roundRect(bx, by, bw, bh, 2);
            cx.stroke();
            cx.beginPath();
            cx.arc(midX, by, shackleR, Math.PI, 0, false);
            cx.stroke();
            cx.globalAlpha = 1;
          } else {
            const glyph = hiddenLocked ? "?" : romanTier(tier);
            if (glyph) {
              cx.fillStyle = unlocked ? colors.text : token("muted-foreground");
              cx.globalAlpha = unlocked ? 1 : 0.85;
              cx.font = `600 ${Math.round(w * 0.31)}px ${SANS}`;
              cx.textAlign = "center";
              cx.textBaseline = "middle";
              cx.fillText(glyph, midX, midY + 0.5);
              cx.globalAlpha = 1;
            }
          }
        } else if (unlocked) {
          cx.fillStyle = colors.stroke;
          cx.beginPath();
          cx.arc(midX, midY, 2.2, 0, Math.PI * 2);
          cx.fill();
        }
      }}
    />
  );
}
