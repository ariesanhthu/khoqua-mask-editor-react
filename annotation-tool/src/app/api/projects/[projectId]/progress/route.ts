import { NextResponse } from 'next/server';
import { requireAdminAccount } from '@/lib/access-service';
import { getPeopleProgress } from '@/lib/progress-service';

/**
 * GET /api/projects/[projectId]/progress — tiến độ theo người (chỉ ADMIN, 2026-12-03). Chỉ có người đang được giao
 * cả nhóm hoặc riêng ảnh trong dự án. Tiến độ theo nhóm dùng sẵn GET /groups.
 */
export async function GET(request: Request, { params }: { params: Promise<{ projectId: string }> }) {
  try {
    await requireAdminAccount(request);
    const { projectId } = await params;
    const result = await getPeopleProgress(projectId);
    if (!result) return NextResponse.json({ code: 'FILE_NOT_FOUND', message: 'Không tìm thấy dự án.' }, { status: 404 });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
}
