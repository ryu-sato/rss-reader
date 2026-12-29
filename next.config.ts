import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  disable: process.env.NODE_ENV === "development",
});

const nextConfig: NextConfig = {
  output: "standalone",
  // Next.js 16.5 は既定で TypeScript CLI を使い、テストを含むプロジェクト全体を型チェックする。
  // 従来どおりテストファイルを除外してビルドするため、コンパイラ API を使う
  experimental: { useTypeScriptCli: false },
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
