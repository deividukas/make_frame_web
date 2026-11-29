import express, { type Express } from "express";
import fs from "fs";
import path from "path";
import { getPageMeta, injectHeadMeta } from "./seo";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // index.html is served by the fallback below so that its head tags can be
  // rewritten per route (title, description, canonical, og:url).
  const indexHtml = fs.readFileSync(path.resolve(distPath, "index.html"), "utf-8");

  app.use(express.static(distPath, { index: false }));

  // fall through to index.html if the file doesn't exist
  app.use("*", async (req, res) => {
    try {
      const meta = await getPageMeta(req.originalUrl);
      res.status(200).type("html").send(injectHeadMeta(indexHtml, meta));
    } catch (error) {
      console.error("[static] head injection failed:", error);
      res.status(200).type("html").send(indexHtml);
    }
  });
}
