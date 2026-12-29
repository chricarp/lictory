// Moves the dots of a picture for behaviors/dots.ts. Runs in a worker, so the
// page's own thread only passes the pointer on: this finds the dots in the
// drawing once, and the graphics card moves and draws them.

import { findDots, radius, side } from "./find-dots";

type Point = readonly [x: number, y: number];

/** Points are in the drawing's own pixels, lengths in CSS pixels. */
export type DotsRequest =
  | {
      type: "open";
      id: number;
      image: ImageBitmap;
      /** Pixels of the drawing in one CSS pixel. */
      scale: number;
      /** Pixels around the drawing for the dots that leave it. */
      margin: Point;
      /** Device pixels in one CSS pixel. */
      density: number;
      canvases: OffscreenCanvas[];
    }
  | { type: "stroke"; id: number; to: Point; reach: number; force: number }
  | { type: "lift"; id: number }
  | { type: "wave"; id: number; at: Point; reach: number }
  | { type: "close"; id: number };
export type DotsReply =
  | { type: "ready" | "moving" | "still"; id: number }
  /** The browser took the graphics card back: a new worker can go on. */
  | { type: "lost" }
  /** This device cannot do it. */
  | { type: "unable" };

const reply = (message: DotsReply) => self.postMessage(message);

/** Seconds after the last touch until every dot is home again. */
const settling = 1.8;
/** Seconds a wave takes to reach its full width. */
const waveTime = 0.65;
const maxWaves = 4;

// One draw call moves every dot by one step and draws it. `state` is a dot's
// offset from home and its speed; transform feedback keeps the next one.
const vertexShader = `#version 300 es
precision highp float;
layout(location = 0) in vec2 home;
layout(location = 1) in vec4 state;
uniform vec2 size;
uniform vec2 margin;
uniform float seconds;
uniform vec4 stroke;
uniform vec2 brush; // reach, force
uniform vec4 waves[${maxWaves}]; // x, y, reach, age
uniform float scale;
out vec4 next;
flat out ivec2 center;

void main() {
  vec2 offset = state.xy;
  vec2 speed = state.zw;
  // Dots differ, or the picture would move like a sheet of rubber.
  float grain = fract(sin(dot(home, vec2(12.9898, 78.233))) * 43758.5453);

  if (brush.y > 0.) {
    vec2 at = home + offset;
    vec2 path = stroke.zw - stroke.xy;
    float along = clamp(dot(at - stroke.xy, path) / max(dot(path, path), 1e-4), 0., 1.);
    vec2 away = at - stroke.xy - path * along;
    float apart = length(away);
    float near = max(0., 1. - apart / brush.x);
    float pace = min(length(path), brush.x);
    speed += near * near * (.25 + grain) * brush.y *
      (path * pace / max(length(path), 1e-4) + away / max(apart, 1e-4) * pace);
  }
  for (int i = 0; i < ${maxWaves}; i++) {
    vec4 wave = waves[i];
    if (wave.z <= 0.) continue;
    vec2 away = home - wave.xy;
    float apart = length(away);
    float front = wave.w / ${waveTime} * wave.z;
    float width = wave.z * .16;
    float crest = max(0., 1. - abs(apart - front) / width);
    float fade = max(0., 1. - front / wave.z);
    speed += away / max(apart, 1e-4) * crest * fade * (.5 + .6 * grain) * 3000. * scale * seconds;
  }
  // A spring home, stiffer the farther out, so the picture never tears.
  float far = min(length(offset) / (22. * scale), 2.5);
  speed += (-offset * (70. + 40. * grain) * (1. + far * far) - speed * 9.) * seconds;
  offset += speed * seconds;

  next = vec4(offset, speed);
  center = ivec2(home);
  vec2 at = (home + margin + .5 + offset) / size * 2. - 1.;
  gl_Position = vec4(at.x, -at.y, 0., 1.);
  gl_PointSize = ${side}.;
}`;

const fragmentShader = `#version 300 es
precision highp float;
uniform sampler2D drawing;
uniform sampler2D owners;
flat in ivec2 center;
out vec4 color;

void main() {
  ivec2 cell = ivec2(gl_PointCoord * ${side}.);
  ivec2 at = center + cell - ${radius};
  // No dot owns the corner of its square: 0 is what is outside the drawing.
  int owner = int(texelFetch(owners, at, 0).r * 255. + .5);
  if (owner == 0 || owner != cell.y * ${side} + cell.x) discard;
  color = texelFetch(drawing, at, 0);
}`;

function createStage() {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext("webgl2", { antialias: false, depth: false });
  if (!gl) return undefined;
  canvas.addEventListener("webglcontextlost", () => reply({ type: "lost" }));
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexShader],
    [gl.FRAGMENT_SHADER, fragmentShader],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.transformFeedbackVaryings(program, ["next"], gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return undefined;
  gl.useProgram(program);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform1i(uniform("drawing"), 0);
  gl.uniform1i(uniform("owners"), 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return {
    canvas,
    gl,
    size: uniform("size"),
    margin: uniform("margin"),
    seconds: uniform("seconds"),
    scale: uniform("scale"),
    stroke: uniform("stroke"),
    brush: uniform("brush"),
    waves: uniform("waves"),
  };
}

type Stage = NonNullable<ReturnType<typeof createStage>>;

function createTexture({ gl }: Stage) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return texture;
}

function createPicture(
  stage: Stage,
  {
    image,
    scale,
    margin,
    density,
    canvases,
  }: Extract<DotsRequest, { type: "open" }>,
) {
  const { gl } = stage;
  const { width, height } = image;
  const reader = new OffscreenCanvas(width, height).getContext("2d", {
    willReadFrequently: true,
  })!;
  reader.drawImage(image, 0, 0);
  const { data } = reader.getImageData(0, 0, width, height);
  const { owners, homes, count } = findDots(data, width, height);

  const drawingTexture = createTexture(stage);
  // The image itself, not `data`: some browsers blur what a page reads back.
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
  const ownersTexture = createTexture(stage);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.R8,
    width,
    height,
    0,
    gl.RED,
    gl.UNSIGNED_BYTE,
    owners,
  );
  image.close();

  const homesBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, homesBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, homes, gl.STATIC_DRAW);
  // Two states that take turns: one is read while the other is written.
  const states = [0, 1].map(() => {
    const buffer = gl.createBuffer();
    const vertices = gl.createVertexArray();
    gl.bindVertexArray(vertices);
    gl.bindBuffer(gl.ARRAY_BUFFER, homesBuffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.UNSIGNED_SHORT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, count * 16, gl.DYNAMIC_COPY);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    return { buffer, vertices };
  });
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  // As large as the picture is shown, and scaled as the browser scales it, so
  // changing places with the image cannot be seen.
  const full = [width + 2 * margin[0], height + 2 * margin[1]] as const;
  const shrink = Math.min(1, density / scale);
  const views = canvases.map((canvas) => {
    canvas.width = Math.round(full[0] * shrink);
    canvas.height = Math.round(full[1] * shrink);
    const view = canvas.getContext("2d")!;
    view.globalCompositeOperation = "copy";
    view.imageSmoothingQuality = "medium";
    return view;
  });
  let turn = 0;
  return {
    /** Seconds until the dots are home; 0 when they are. */
    left: 0,
    /** Whether the page knows that they move. */
    announced: false,
    pen: undefined as Point | undefined,
    stroke: undefined as
      { from: Point; to: Point; reach: number; force: number } | undefined,
    waves: [] as { at: Point; reach: number; age: number }[],
    draw(seconds: number) {
      const { canvas } = stage;
      // It only grows: two pictures can move at once.
      if (canvas.width < full[0]) canvas.width = full[0];
      if (canvas.height < full[1]) canvas.height = full[1];
      gl.viewport(0, canvas.height - full[1], ...full);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(stage.size, ...full);
      gl.uniform2f(stage.margin, ...margin);
      gl.uniform1f(stage.seconds, seconds);
      gl.uniform1f(stage.scale, scale);
      const { stroke } = this;
      if (stroke) gl.uniform4f(stage.stroke, ...stroke.from, ...stroke.to);
      gl.uniform2f(
        stage.brush,
        (stroke?.reach ?? 1) * scale,
        stroke?.force ?? 0,
      );
      this.stroke = undefined;
      const waves = new Float32Array(maxWaves * 4);
      this.waves.forEach(({ at, reach, age }, i) => {
        waves.set([...at, reach * scale, age], i * 4);
      });
      gl.uniform4fv(stage.waves, waves);
      for (const wave of this.waves) wave.age += seconds;
      this.waves = this.waves.filter(({ age }) => age < waveTime);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, drawingTexture);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, ownersTexture);
      gl.bindVertexArray(states[turn]!.vertices);
      turn = 1 - turn;
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, states[turn]!.buffer);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, count);
      gl.endTransformFeedback();
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      for (const view of views)
        view.drawImage(
          canvas,
          0,
          0,
          ...full,
          0,
          0,
          view.canvas.width,
          view.canvas.height,
        );
    },
    /** Puts every dot exactly at home. */
    rest() {
      for (const { buffer } of states) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, count * 16, gl.DYNAMIC_COPY);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      this.waves = [];
      this.stroke = undefined;
      this.draw(0);
    },
    close() {
      gl.deleteTexture(drawingTexture);
      gl.deleteTexture(ownersTexture);
      gl.deleteBuffer(homesBuffer);
      for (const { buffer, vertices } of states) {
        gl.deleteBuffer(buffer);
        gl.deleteVertexArray(vertices);
      }
    },
  };
}

let stage: Stage | undefined;
const pictures = new Map<number, ReturnType<typeof createPicture>>();
let last = 0;
let running = false;
/** Seconds between frames, over the last twenty or so. */
let pace = 1 / 60;

function frame(now: number) {
  const gap = Math.max((now - last) / 1000, 0);
  const elapsed = Math.min(gap, 1 / 4);
  const seconds = Math.min(elapsed, 1 / 20);
  last = now;
  running = false;
  // Better an image that stands still than dots that stutter. One long frame
  // is a hitch, and more than a second is a tab in the background.
  if (gap < 1) pace += (Math.min(gap, 1 / 10) - pace) / 10;
  if (pace > 1 / 25) return reply({ type: "unable" });
  for (const [id, picture] of pictures) {
    if (!picture.left) continue;
    if (!picture.announced) {
      // The browser has shown the dots at home by now: the image can go.
      picture.announced = true;
      reply({ type: "moving", id });
    }
    picture.left = Math.max(0, picture.left - elapsed);
    if (picture.left) picture.draw(seconds);
    else picture.rest();
    if (picture.left) running = true;
    else {
      picture.announced = false;
      reply({ type: "still", id });
    }
  }
  if (running) self.requestAnimationFrame(frame);
}

function wake(picture: ReturnType<typeof createPicture>) {
  if (!picture.left) {
    // The dots at home, in place of the picture, before anything moves.
    const { stroke, waves } = picture;
    picture.stroke = undefined;
    picture.waves = [];
    picture.draw(0);
    Object.assign(picture, { stroke, waves });
  }
  picture.left = settling;
  if (running) return;
  running = true;
  last = performance.now();
  self.requestAnimationFrame(frame);
}

self.onmessage = ({ data }: MessageEvent<DotsRequest>) => {
  if (data.type === "open") {
    stage ??= createStage();
    if (!stage) return reply({ type: "unable" });
    pictures.set(data.id, createPicture(stage, data));
    return reply({ type: "ready", id: data.id });
  }
  const picture = pictures.get(data.id);
  if (!picture) return;
  switch (data.type) {
    case "close":
      picture.close();
      pictures.delete(data.id);
      break;
    case "lift":
      picture.pen = undefined;
      break;
    case "stroke": {
      const { to, reach, force } = data;
      // Moves that arrive between two frames join into one stroke, but not
      // with one from before the pointer left.
      const from = picture.pen && (picture.stroke?.from ?? picture.pen);
      picture.pen = to;
      if (!from) {
        picture.stroke = undefined;
        break;
      }
      picture.stroke = { from, to, reach, force };
      wake(picture);
      break;
    }
    case "wave":
      picture.waves = [
        ...picture.waves.slice(1 - maxWaves),
        { at: data.at, reach: data.reach, age: 0 },
      ];
      wake(picture);
  }
};
