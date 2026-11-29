"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { logoutAgency } from "@/actions/agency";
import { LogOut, UserCircle2, LayoutDashboard, ListChecks, Calendar } from "lucide-react";
import { cn } from "@/lib/utils";

// 관리자 사이드바의 명단보기·캘린더와 같은 이름을 쓴다.
const AGENCY_MENU = [
    { name: "예약관리", href: "/agency-dashboard", icon: LayoutDashboard },
    { name: "명단보기", href: "/agency-dashboard/list", icon: ListChecks },
    { name: "캘린더", href: "/agency-dashboard/calendar", icon: Calendar },
];
import { useEffect, useState } from "react";
import { getAgencySession } from "@/actions/agency";

export default function AgencyLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    const pathname = usePathname();
    const router = useRouter();
    const isLoginPage = pathname === "/agency-login";
    const [agencyName, setAgencyName] = useState<string | null>(null);

    useEffect(() => {
        if (!isLoginPage) {
            getAgencySession().then(session => {
                if (session.name) setAgencyName(session.name);
            });
        }
    }, [isLoginPage]);

    const handleLogout = async () => {
        await logoutAgency();
        router.push("/agency-login");
    };

    return (
        <div className="min-h-screen bg-gray-50 font-sans flex flex-col">
            {!isLoginPage && (
                <header className="bg-white shadow-sm border-b border-gray-200 py-4 px-6 sticky top-0 z-40">
                    <div className="max-w-[1600px] 2xl:max-w-[2200px] mx-auto flex justify-between items-center">
                        <div className="flex items-center gap-2 sm:gap-4">
                            <div>
                                <h1 className="text-xl sm:text-2xl font-extrabold text-blue-700 tracking-tight flex items-center gap-2">
                                    OCEANSTAR
                                </h1>
                                <p className="text-[10px] sm:text-sm font-semibold text-gray-500 mt-0.5 sm:mt-1">
                                    여행사 전용 파트너 시스템
                                </p>
                            </div>
                        </div>
                        <div className="flex items-center gap-6">
                            {agencyName && (
                                <div className="flex items-center gap-1 sm:gap-2 text-gray-700 font-bold bg-blue-50 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl sm:rounded-full border border-blue-100 text-xs sm:text-base max-w-[120px] sm:max-w-none truncate">
                                    <UserCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-blue-600 flex-shrink-0" />
                                    <span className="truncate">{agencyName}</span>
                                </div>
                            )}
                            <button
                                onClick={handleLogout}
                                className="flex items-center gap-2 text-gray-600 hover:text-red-600 font-bold text-sm sm:text-lg transition-colors bg-gray-100 hover:bg-red-50 px-3 sm:px-4 py-2 rounded-xl"
                            >
                                <LogOut className="w-5 h-5" />
                                <span className="hidden sm:inline">로그아웃</span>
                            </button>
                        </div>
                    </div>
                    <nav className="max-w-[1600px] 2xl:max-w-[2200px] mx-auto mt-3 -mb-4 flex gap-1 overflow-x-auto">
                        {AGENCY_MENU.map(item => {
                            // "/agency-dashboard" 는 하위 메뉴 경로의 접두사이기도 해서 정확히 같을 때만 활성
                            const active = item.href === "/agency-dashboard"
                                ? pathname === item.href
                                : pathname.startsWith(item.href);
                            const Icon = item.icon;
                            return (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    className={cn(
                                        "flex items-center gap-1.5 px-3 sm:px-4 py-2.5 text-sm font-bold border-b-2 whitespace-nowrap transition-colors",
                                        active
                                            ? "border-indigo-600 text-indigo-700"
                                            : "border-transparent text-gray-500 hover:text-gray-800 hover:border-gray-300"
                                    )}
                                >
                                    <Icon className="w-4 h-4" />
                                    {item.name}
                                </Link>
                            );
                        })}
                    </nav>
                </header>
            )}

            <main className="flex-1 w-full max-w-[1600px] 2xl:max-w-[2200px] mx-auto p-4 sm:p-6 lg:p-8">
                {children}
            </main>
        </div>
    );
}
