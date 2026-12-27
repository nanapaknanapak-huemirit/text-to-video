export const THEMES = Object.freeze([
  Object.freeze({
    id: "aurora",
    name: "Aurora",
    blurb: "Electric midnight gradients for launches and manifestos.",
    font: "sans",
    weight: 600,
    accentWeight: 700,
    italicAccent: false,
    uppercase: false,
    lineHeight: 1.07,
    align: "start",
    animation: "rise",
    accentStyle: "color",
    highlightRadius: 0.2,
    shadow: "rgba(0, 0, 0, 0.4)",
    colors: Object.freeze({
      bg: "#070b16",
      ink: "#f7f4ec",
      accent: "#ffcf6b",
      onAccent: "#0b1020",
      muted: "rgba(247, 244, 236, 0.64)"
    }),
    swatch: Object.freeze(["#070b16", "#53e6d6", "#7c5cff", "#ffcf6b"])
  }),
  Object.freeze({
    id: "paper",
    name: "Paper",
    blurb: "Editorial ink on warm stock, with a vermilion accent.",
    font: "serif",
    weight: 400,
    accentWeight: 400,
    italicAccent: true,
    uppercase: false,
    lineHeight: 1.0,
    align: "start",
    animation: "mask",
    accentStyle: "color",
    highlightRadius: 0.1,
    shadow: "",
    colors: Object.freeze({
      bg: "#f2eadc",
      ink: "#1c1915",
      accent: "#c8442b",
      onAccent: "#fff8ec",
      muted: "rgba(28, 25, 21, 0.62)"
    }),
    swatch: Object.freeze(["#f2eadc", "#1c1915", "#c8442b", "#d9cdb9"])
  }),
  Object.freeze({
    id: "neon",
    name: "Neon",
    blurb: "Loud, centred type with acid-lime pop for social reels.",
    font: "sans",
    weight: 700,
    accentWeight: 700,
    italicAccent: false,
    uppercase: true,
    lineHeight: 1.14,
    align: "center",
    animation: "pop",
    accentStyle: "highlight",
    highlightRadius: 0.22,
    shadow: "rgba(0, 0, 0, 0.55)",
    colors: Object.freeze({
      bg: "#08080c",
      ink: "#f6f4ff",
      accent: "#d7ff3f",
      onAccent: "#08080c",
      muted: "rgba(246, 244, 255, 0.62)"
    }),
    swatch: Object.freeze(["#08080c", "#3df2ff", "#ff3d8d", "#d7ff3f"])
  }),
  Object.freeze({
    id: "sunset",
    name: "Sunset",
    blurb: "A striped sun and warm serif for stories with heart.",
    font: "serif",
    weight: 400,
    accentWeight: 400,
    italicAccent: true,
    uppercase: false,
    lineHeight: 1.0,
    align: "start",
    animation: "rise",
    accentStyle: "color",
    highlightRadius: 0.1,
    shadow: "rgba(42, 17, 66, 0.55)",
    colors: Object.freeze({
      bg: "#e8553f",
      ink: "#fff4e4",
      accent: "#ffe17a",
      onAccent: "#321126",
      muted: "rgba(255, 244, 228, 0.76)"
    }),
    swatch: Object.freeze(["#2a1142", "#e8553f", "#ffb35c", "#ffe17a"])
  }),
  Object.freeze({
    id: "noir",
    name: "Noir",
    blurb: "Black-and-cream spotlight drama with big screen energy.",
    font: "sans",
    weight: 700,
    accentWeight: 700,
    italicAccent: false,
    uppercase: true,
    lineHeight: 1.16,
    align: "center",
    animation: "mask",
    accentStyle: "highlight",
    highlightRadius: 0.05,
    shadow: "rgba(0, 0, 0, 0.55)",
    colors: Object.freeze({
      bg: "#101010",
      ink: "#f4f0e6",
      accent: "#f4f0e6",
      onAccent: "#101010",
      muted: "rgba(244, 240, 230, 0.58)"
    }),
    swatch: Object.freeze(["#101010", "#3b3a37", "#bdb7a9", "#f4f0e6"])
  })
]);

export const THEME_IDS = Object.freeze(THEMES.map((theme) => theme.id));

export function getTheme(id) {
  return THEMES.find((theme) => theme.id === id) || THEMES[0];
}
