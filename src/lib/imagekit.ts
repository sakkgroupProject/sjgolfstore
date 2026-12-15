import "server-only";

import ImageKit from "imagekit";

const imagekit = new ImageKit({
  publicKey: process.env.IMAGEKIT_PUBLIC_KEY || "",
  privateKey: process.env.IMAGEKIT_PRIVATE_KEY || "",
  urlEndpoint: process.env.IMAGEKIT_URL_ENDPOINT || "",
});

export function getImageKitClient() {
  const missing = [
    !process.env.IMAGEKIT_PUBLIC_KEY,
    !process.env.IMAGEKIT_PRIVATE_KEY,
    !process.env.IMAGEKIT_URL_ENDPOINT,
  ].some(Boolean);

  if (missing) {
    throw new Error("ImageKit environment variables are missing. Set IMAGEKIT_PUBLIC_KEY, IMAGEKIT_PRIVATE_KEY and IMAGEKIT_URL_ENDPOINT.");
  }

  return imagekit;
}

function sanitizeFolder(folder: string | undefined): string {
  const clean = (folder ?? "/uploads")
    .replace(/\.\./g, "")
    .replace(/[^a-zA-Z0-9/_-]/g, "")
    .replace(/\/+/g, "/");
  return clean.startsWith("/") ? clean : `/${clean}`;
}

function sanitizeFileName(name: string | undefined): string {
  const base = (name ?? `upload-${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base || `upload-${Date.now()}`;
}

export async function uploadToImageKit(
  file: File | Blob,
  options: { folder?: string; fileName?: string } = {},
) {
  const client = getImageKitClient();
  const fileBuffer = Buffer.from(await file.arrayBuffer());

  const result = await client.upload({
    file: fileBuffer,
    fileName: sanitizeFileName(options.fileName),
    folder: sanitizeFolder(options.folder),
    useUniqueFileName: true,
    tags: ["sj-golf-store"],
  });

  return {
    url: result.url,
    fileId: result.fileId,
    name: result.name,
    width: result.width,
    height: result.height,
  };
}

export function imageKitUrl(path: string, transformations?: Record<string, string | number>) {
  const endpoint = (process.env.IMAGEKIT_URL_ENDPOINT || "").replace(/\/+$/, "");
  if (!endpoint) return path;

  const cleanPath = path.startsWith("http")
    ? path
    : `${endpoint}/${path.replace(/^\/+/, "")}`;

  if (!transformations || Object.keys(transformations).length === 0) {
    return cleanPath;
  }

  try {
    const tr = Object.entries(transformations)
      .map(([k, v]) => `${k}-${v}`)
      .join(",");
    const url = new URL(cleanPath);
    url.searchParams.set("tr", tr);
    return url.toString();
  } catch {
    return cleanPath;
  }
}
