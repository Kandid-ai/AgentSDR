import { launchPersistentContext } from "cloakbrowser";
const ctx = await launchPersistentContext({
  userDataDir: process.argv[2], headless: true, extensionPaths: [process.argv[3]], locale: "en-US", timezone: "Asia/Singapore",
  proxy: { server: "http://51.194.232.225:42664", username: "z3PKJWEdZh5mHbp", password: "oDHUpU8sZa65ahR" },
});
try {
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  try { await page.goto("https://ipv4.icanhazip.com/"); console.log("exit IP in browser:", (await page.textContent("body"))?.trim()); } catch (e) { console.log("icanhazip error:", (e as Error).message.split("\n")[0]); }
  const t0 = Date.now();
  try {
    await page.goto("https://web.whatsapp.com/", { waitUntil: "domcontentloaded" });
    const qr = await page.locator("canvas[aria-label]").first().waitFor({ timeout: 60000 }).then(() => "login QR shown", () => "no QR");
    console.log("whatsapp:", qr, "after", Date.now() - t0, "ms");
  } catch (e) { console.log("whatsapp error:", (e as Error).message.split("\n")[0]); }
} finally { await ctx.close(); }
