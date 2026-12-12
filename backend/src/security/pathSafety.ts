import path from "node:path";

export class PathTraversalError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "PathTraversalError";
  }
}

/**
 * Resolves a path strictly inside `baseDir`, blocking `..`, null bytes,
 * and absolute escapes.
 */
export function resolveSafePath(baseDir: string, ...segments: string[]): string {
  for (const segment of segments) {
    if (segment.includes("\0")) {
      throw new PathTraversalError("Null byte is not allowed in file path");
    }
  }

  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...segments);
  const relative = path.relative(resolvedBase, resolvedTarget);

  if (
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    throw new PathTraversalError(
      `Path escapes storage root: ${segments.join("/")}`,
    );
  }

  return resolvedTarget;
}
