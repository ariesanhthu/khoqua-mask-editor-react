import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { AGENT_GUIDE_MARKDOWN, agentGuidePayload } from '@/lib/agent-guide';

/**
 * GET /api/agent — hướng dẫn cho agent dùng Mask Editor MCP (2026-12-17, người dùng yêu cầu "api page để agent get").
 * Chỉ đọc, cần đăng nhập như mọi `/api/*` (proxy kiểm cookie). Mặc định JSON: guide (markdown), quy trình, công cụ
 * MCP, endpoint, kèm tài khoản đang gọi. `?format=markdown` trả văn bản markdown. Nội dung ở `lib/agent-guide.ts`.
 */
export async function GET(request: Request) {
  const user = await requireAuth(request);
  const format = new URL(request.url).searchParams.get('format');
  if (format === 'markdown' || format === 'md') {
    return new Response(AGENT_GUIDE_MARKDOWN, {
      headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  return NextResponse.json(
    { ...agentGuidePayload(), account: { userId: user.userId, displayName: user.displayName, role: user.role } },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
