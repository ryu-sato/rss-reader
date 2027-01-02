import { auth } from "@/features/auth/lib/auth"
import { limitRequestBody } from "@/features/auth/lib/limit-request-body"
import { toNextJsHandler } from "better-auth/next-js"

// 認証の POST はどれも小さな JSON かフォームなので、余裕を見た上限にする
const MAX_BODY_BYTES = 64 * 1024

const handlers = toNextJsHandler(auth)

export const GET = handlers.GET
export const POST = limitRequestBody(handlers.POST, MAX_BODY_BYTES)
