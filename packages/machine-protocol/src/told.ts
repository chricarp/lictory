// What Lictory tells an agent, set apart from what people wrote: a workspace
// shows only theirs.
export const told = (...parts: (string | null | undefined | false)[]) => {
  const text = parts.filter(Boolean).join("\n\n");
  return text && `<lictory>\n${text}\n</lictory>`;
};
