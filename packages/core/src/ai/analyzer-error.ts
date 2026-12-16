// A model call failed; the message is written for people. Its own module so
// code that only recognizes the error does not load the AI SDK.
export class AnalyzerError extends Error {}
