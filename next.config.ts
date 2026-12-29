import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
});

const nextConfig: NextConfig = {
  output: "standalone",
  cacheMaxMemorySize: 0, // メモリキャッシュを無効化し、ファイルキャッシュのみ使用
  // PrismaとlibSQLはNode.jsネイティブモジュールを使用するため、Edge Runtimeにバンドルさせない
  serverExternalPackages: ["@prisma/client", "@libsql/client", "libsql", "better-auth"],
  images: {
    // 画像最適化 API (/_next/image) は使わないため無効化する
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**",
      },
      {
        protocol: "http",
        hostname: "**",
      },
    ],
  },
};

export default withSerwist(nextConfig);
