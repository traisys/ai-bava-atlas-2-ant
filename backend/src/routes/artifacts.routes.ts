import { Router } from "express";

import { getBavaCore } from "../core/runtime";

const artifactsRouter = Router();

/**
 * Serves immutable raw originals (PDF/HTML) strictly over HTTP
 * so Web UI and future Electron shell never touch file:// paths.
 */
artifactsRouter.get("/:id/raw", async (req, res) => {
  const artifactId = req.params.id;
  const core = getBavaCore();
  const artifact = core.database.getArtifactById(artifactId);

  if (!artifact) {
    res.status(404).json({
      error: "not_found",
      message: "Artifact not found.",
    });
    return;
  }

  try {
    const fileBuffer = await core.fileStore.readSafeFile(artifact.rawPath);
    res.setHeader("Content-Type", artifact.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");

    const wantsDownload = req.query.download === "1";
    if (wantsDownload) {
      const requestedName =
        typeof req.query.filename === "string" ? req.query.filename : "";
      const safeFilename =
        requestedName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) ||
        `${artifact.sha256.slice(0, 12)}.bin`;
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${safeFilename}"`,
      );
    }

    // Isolate untrusted HTML originals so embedded scripts cannot execute
    if (!wantsDownload && artifact.mimeType.includes("text/html")) {
      res.setHeader(
        "Content-Security-Policy",
        "sandbox; default-src 'none'; img-src https: data:; style-src 'unsafe-inline';",
      );
    }

    res.send(fileBuffer);
  } catch {
    res.status(404).json({
      error: "file_missing",
      message: "Raw artifact file is missing from storage.",
    });
  }
});

export default artifactsRouter;
