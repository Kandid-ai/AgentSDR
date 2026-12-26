import { launchPersistentContext } from "cloakbrowser";
// The extension's agent graph: a context of its own, voice gain → MediaStreamDestination (the fake mic),
// 24 kHz buffers played into it, its track cloned and fed back through a ScriptProcessor — with and
// without the voice also connected to the speakers (the monitor).
const GRAPH = (monitor: boolean) => `new Promise((resolve) => {
  const ctx = new AudioContext();
  const voice = ctx.createGain();
  if (${monitor}) voice.connect(ctx.destination);
  const mic = ctx.createMediaStreamDestination();
  voice.connect(mic);
  const clone = mic.stream.getAudioTracks()[0].clone();
  const rec = ctx.createMediaStreamDestination();
  ctx.createMediaStreamSource(new MediaStream([clone])).connect(rec);
  const sp = ctx.createScriptProcessor(4096, 1, 1);
  const sink = ctx.createMediaStreamDestination();
  ctx.createMediaStreamSource(mic.stream).connect(sp); sp.connect(sink);
  let blocks = 0; sp.onaudioprocess = () => { blocks++; };
  const recorder = new MediaRecorder(rec.stream); recorder.start(1000);
  let head = 0;
  const play = () => { const b = ctx.createBuffer(1, 4800, 24000); const d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.sin(i / 10) * 0.3; const s = ctx.createBufferSource(); s.buffer = b; s.connect(voice); head = Math.max(ctx.currentTime + 0.03, head); s.start(head); head += b.duration; };
  const t = setInterval(play, 150);
  setTimeout(() => { clearInterval(t); recorder.stop(); resolve({ state: ctx.state, blocks }); }, 20000);
})`;
for (const monitor of [true, false]) {
  const ctx = await launchPersistentContext({ userDataDir: `${process.argv[2]}-${monitor}`, headless: false, args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  let crashed = false; page.on("crash", () => { crashed = true; });
  await page.goto("https://example.com/");
  const r = await page.evaluate(GRAPH(monitor)).catch((e) => `error: ${(e as Error).message.split("\n")[0]}`);
  console.log(`monitor ${monitor ? "on " : "off"}: ${crashed ? "RENDERER CRASHED" : JSON.stringify(r)}`);
  await ctx.close();
}
