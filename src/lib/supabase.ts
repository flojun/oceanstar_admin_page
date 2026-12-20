import { createBrowserClient } from '@supabase/ssr'

if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL");
}
if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_ANON_KEY");
}

// trim: Vercel 값 끝에 줄바꿈이 붙어 있다. REST 헤더는 브라우저가 공백을 떼 주지만,
// Realtime 은 키를 URL(?apikey=)에 그대로 실어서 %0A 가 붙은 키로 401 이 난다.
export const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL.trim(),
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY.trim()
);
