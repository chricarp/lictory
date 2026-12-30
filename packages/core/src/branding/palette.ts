// Lictory's colors for what cannot read a stylesheet: email, the desktop
// app's windows, the last-resort error page. The source is
// packages/ui/src/brand.css; its test (theme.test.ts) keeps the two equal.
export const palette = {
  light: {
    primary: "#1b3df0",
    onPrimary: "#ffffff",
    ground: "#f3f4f4",
    paper: "#ffffff",
    field: "#eceef0",
    text: "#0c0e16",
    textQuiet: "#555a66",
    link: "#1b3df0",
    line: "#d6d9df",
    rule: "#e6e8eb",
  },
  dark: {
    primary: "#3f5cff",
    onPrimary: "#ffffff",
    ground: "#0c0e16",
    paper: "#151823",
    field: "#1c202d",
    text: "#f1f2f6",
    textQuiet: "#a6abb9",
    link: "#9db0ff",
    line: "#2c3140",
    rule: "#232836",
  },
} as const;
