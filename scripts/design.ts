// The design system's values, written out here rather than read from the
// stylesheet, so that the stylesheet is checked against something else.
import postcss from "postcss";

const COLOURS: Record<string, string> = {
  "--ground": "#F4F6F8",
  "--surface": "#FFFFFF",
  "--surface-sunken": "#EDF0F3",
  "--line": "#DCE2E8",
  "--line-strong": "#C2CBD4",
  "--ink": "#141A20",
  "--ink-muted": "#5A6673",
  "--ink-faint": "#8A96A3",
  "--action": "#1B5E8C",
  "--action-hover": "#16507A",
  "--action-press": "#113F61",
  "--action-ring": "rgba(27, 94, 140, 0.28)",
  "--state-settled": "#2F6B4F",
  "--state-settled-bg": "#E8F1EC",
  "--state-pending": "#8A6A1F",
  "--state-pending-bg": "#F7F1E2",
  "--state-blocked": "#9A4A3C",
  "--state-blocked-bg": "#F6EBE8",
  "--state-neutral": "#5A6673",
  "--state-neutral-bg": "#EDF0F3",
  "--class-g": "#5A6673",
  "--class-c": "#4A5C8C",
  "--class-m": "#6B5B8C",
  "--class-w": "#1B5E8C",
};
/** Named in the text rather than the palette: the raised dark action and the two shadows. */
const OTHER_COLOURS = ["#3E8FC4", "rgba(20, 26, 32, 0.08)", "rgba(20, 26, 32, 0.18)"];
const TYPE_SIZES = new Set([32, 20, 15, 13, 11]);
const LINE_HEIGHTS = new Set([36, 26, 22, 18, 14, 20]);
const RADII = new Set([4, 8, 12]);
const SPACING = new Set([0, 4, 8, 12, 16, 24, 32, 48, 64]);
/** The one layout measurement section 8 fixes. It is only allowed by name. */
const RAIL = { name: "--rail", value: "240px" };
const FAMILIES = ["Schibsted Grotesk", "JetBrains Mono"];

const COLOUR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/gi;
const COLOUR_PROPERTY = /^(color|background|background-color|border(-.+)?|outline(-color)?|fill|stroke|text-decoration-color|box-shadow|caret-color|accent-color)$/;
const COLOUR_NAME =
  /(?<![-\w])(?:black|white|red|green|blue|gr[ae]y|yellow|orange|purple|pink|brown|navy|teal|silver|gold|maroon|olive|lime|aqua|cyan|magenta|fuchsia|indigo|violet|crimson|coral|salmon|tomato|beige|ivory|tan|\w+(?:blue|green|gr[ae]y|red|white|pink|orange))(?![-\w])/i;
const SPACING_PROPERTY = /^(margin|padding)(-.+)?$|^(row-|column-)?gap$/;

/** One spelling for a colour, whatever the build tool turned it into. */
function normal(colour: string): string {
  const text = colour.toLowerCase();
  let channels: number[];
  let alpha = 1;
  if (text.startsWith("#")) {
    let hex = text.slice(1);
    if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("");
    channels = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    if (hex.length === 8) alpha = parseInt(hex.slice(6), 16) / 255;
  } else if (/^rgba?\(/.test(text)) {
    const parts = text.replace(/^rgba?\(|\)$/g, "").split(/[\s,/]+/).filter(Boolean).map(Number);
    channels = parts.slice(0, 3);
    alpha = parts[3] ?? 1;
  } else {
    return text;
  }
  return `${channels.join(",")},${alpha.toFixed(2)}`;
}

export function checkDesign(css: string): { checked: number; problems: string[] } {
  const root = postcss.parse(css);
  const problems: string[] = [];
  let checked = 0;
  const allowed = new Set([...Object.values(COLOURS), ...OTHER_COLOURS].map(normal));

  // Token definitions, light first since that is the default.
  const tokens = new Map<string, string>();
  root.walkRules((rule) => {
    if (rule.selector !== ":root" || rule.parent?.type === "atrule") return;
    rule.walkDecls(/^--/, (decl) => void tokens.set(decl.prop, decl.value.trim()));
  });
  for (const [name, value] of Object.entries(COLOURS)) {
    checked++;
    const actual = tokens.get(name);
    if (!actual || normal(actual) !== normal(value)) problems.push(`${name} is ${actual ?? "missing"}, and should be ${value}`);
  }

  checked++;
  if (tokens.get(RAIL.name) !== RAIL.value) problems.push(`${RAIL.name} should be ${RAIL.value}`);

  const resolve = (value: string): string => {
    let text = value;
    for (let i = 0; i < 10 && text.includes("var("); i++) {
      text = text.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/g, (_, name: string, fallback?: string) => tokens.get(name) ?? fallback ?? "unset");
    }
    return text;
  };
  const lengths = (value: string) => [...value.matchAll(/(-?\d*\.?\d+)(px|r?em|%|vw|vh|pt|ch)?(?![\w.])/g)].map(([text, n, unit]) => ({ text, n: Number(n), unit }));

  root.walkDecls((decl) => {
    const at = `${decl.parent?.type === "rule" ? (decl.parent as postcss.Rule).selector : "@"} { ${decl.prop}: ${decl.value} }`;
    const { prop, value } = decl;
    if (prop === "src") return;
    const report = (reason: string) => problems.push(`${reason} in ${at}`);

    for (const [literal] of value.matchAll(COLOUR_LITERAL)) {
      checked++;
      // The build tool writes `transparent` as #0000.
      if (normal(literal) !== "0,0,0,0.00" && !allowed.has(normal(literal))) report(`Colour ${literal} is not a token`);
    }
    if (COLOUR_PROPERTY.test(prop) || prop.startsWith("--")) {
      const name = COLOUR_NAME.exec(value.replace(/var\([^)]*\)/g, ""));
      if (name) report(`Colour ${name[0]} is not a token`);
    }
    if (/gradient\(/.test(value)) report("Gradients are not allowed");

    if (prop === "font-size" || /^--text-/.test(prop)) {
      checked++;
      for (const { n, unit, text } of lengths(resolve(value))) if (unit !== "px" || !TYPE_SIZES.has(n)) report(`Type size ${text} is not in the scale`);
    }
    if (prop === "font" && value !== "inherit") {
      checked++;
      const match = /(\d+)px\s*\/\s*(\d+)px/.exec(resolve(value));
      if (!match) report("Type size could not be read");
      else {
        if (!TYPE_SIZES.has(Number(match[1]))) report(`Type size ${match[1]}px is not in the scale`);
        if (!LINE_HEIGHTS.has(Number(match[2]))) report(`Line height ${match[2]}px is not in the scale`);
      }
    }
    if (prop === "font-family") {
      checked++;
      if (!FAMILIES.some((family) => resolve(value).includes(family))) report("Typeface is not in the system");
    }
    if (/radius$/.test(prop) || /^--r-/.test(prop)) {
      checked++;
      for (const { n, unit, text } of lengths(resolve(value))) {
        // 50% draws the dot the badge calls for.
        if (!(unit === "%" && n === 50) && n !== 0 && !(unit === "px" && RADII.has(n))) report(`Radius ${text} is not a token`);
      }
    }
    if ((SPACING_PROPERTY.test(prop) && value !== `var(${RAIL.name})`) || /^--s-/.test(prop)) {
      checked++;
      for (const { n, unit, text } of lengths(resolve(value))) if ((n !== 0 && unit !== "px") || !SPACING.has(n)) report(`Spacing ${text} is not a step`);
    }
    if (prop === "box-shadow") {
      checked++;
      if (!/^(none|var\(--shadow-(pop|modal)\))$/.test(value)) report("Shadow is not a token");
    }
    if (/^(animation|transition)(-timing-function)?$/.test(prop) && value !== "none") {
      checked++;
      if (/cubic-bezier|steps\(|(?<![-\w])(linear|ease|ease-in|ease-out|ease-in-out)(?![-\w])/.test(value)) report("Motion curve is not a token");
    }
  });
  return { checked, problems };
}
