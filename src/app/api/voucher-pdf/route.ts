import { NextResponse, type NextRequest } from 'next/server';
import { supabaseServer } from '@/lib/supabaseServer';

/**
 * 마이리얼트립 자동처리(Claude 예약 작업)가 대화방에 바우처를 첨부할 때 쓰는 주소.
 * 파트너센터 페이지의 크롬이 fetch 로 PDF 를 받아 파일 입력칸에 넣는다.
 *
 * GET /api/voucher-pdf?f=ko/HP_2.pdf&t=<토큰>
 * - f: Storage 'vouchers' 버킷 안의 경로. 정해진 모양만 허용한다.
 * - t: automation_tokens(name='voucher_pdf') 의 토큰. 표는 RLS 로 막혀 있어 서비스 키·SQL 로만 읽힌다.
 *      토큰을 바꾸려면 그 행의 token 만 새로 넣으면 된다.
 */
const BUCKET = 'vouchers';
const FILE_PATTERN = /^(ko|en)\/[A-Za-z]+_(1|2|3_\d{3,4})\.pdf$/;
const ALLOWED_ORIGIN = 'https://partner.myrealtrip.com';

function withCors(res: NextResponse) {
    res.headers.set('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.headers.set('Vary', 'Origin');
    res.headers.set('Cache-Control', 'no-store');
    return res;
}

export async function GET(request: NextRequest) {
    const file = request.nextUrl.searchParams.get('f') ?? '';
    const token = request.nextUrl.searchParams.get('t') ?? '';

    if (!FILE_PATTERN.test(file) || !token) {
        return withCors(NextResponse.json({ error: 'bad request' }, { status: 400 }));
    }

    const { data: row } = await supabaseServer
        .from('automation_tokens')
        .select('token')
        .eq('name', 'voucher_pdf')
        .maybeSingle();

    if (!row?.token || row.token !== token) {
        return withCors(NextResponse.json({ error: 'unauthorized' }, { status: 401 }));
    }

    const { data, error } = await supabaseServer.storage.from(BUCKET).download(file);
    if (error || !data) {
        return withCors(NextResponse.json({ error: 'not found' }, { status: 404 }));
    }

    const res = new NextResponse(await data.arrayBuffer(), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
    });
    return withCors(res);
}
