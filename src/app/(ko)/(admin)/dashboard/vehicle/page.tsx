"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
    DndContext,
    DragOverlay,
    closestCorners,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    DragStartEvent,
    DragOverEvent,
    DragEndEvent,
    defaultDropAnimationSideEffects,
    DropAnimation,
    useDroppable,
} from '@dnd-kit/core';
import {
    arrayMove,
    sortableKeyboardCoordinates,
    SortableContext,
    verticalListSortingStrategy
} from '@dnd-kit/sortable';
import { supabase } from '@/lib/supabase';
import { Reservation, isInManifest } from '@/types/reservation';
import { calculateTotalPax, cn, parseSplitPickup } from '@/lib/utils';
import { getHawaiiTomorrowStr, getKoreanDay } from '@/lib/timeUtils';
import { Vehicle, Driver, VehicleState } from '@/types/vehicle';
import { VehicleDropZone } from '@/components/vehicle/VehicleDropZone';
import { DraggableBar } from '@/components/vehicle/DraggableBar';
import { VehicleManifestTable } from '@/components/vehicle/VehicleManifestTable';
import type { TourSetting } from '@/lib/tourUtils';
import { getDisplayOrder, getOptionGroupKey } from '@/lib/tourUtils';

// ... (imports remain)
import { DriverManager } from '@/components/vehicle/DriverManager';
import { DatePicker } from '@/components/ui/DatePicker';
import { toPng } from 'html-to-image';
import { Download, Copy, Share2 } from 'lucide-react';

const dropAnimation: DropAnimation = {
    sideEffects: defaultDropAnimationSideEffects({
        styles: {
            active: {
                opacity: '0.5',
            },
        },
    }),
};

const PICKUP_TIMES: Record<string, string> = {
    "프린스": "07:45",
    "카할라": "07:10",
    "카라이": "07:40",
    "일리카이": "07:45",
    "HGI": "07:30",
    "알모": "07:45",
    "소화전": "07:30",
    "직접": "07:50",
    "QK": "07:20",
    "IHOP": "07:40",
    "HP": "07:20",
    "모나크": "07:45",
    "HM": "07:35",
    "마루": "07:30",
    "코트야드": "07:40",
    "코트": "07:40",
    "WR": "07:30",
    "HV(할레)": "07:45",
    "HIE": "07:40",
    "리츠": "07:40",
    "Azure": "07:50",
    "SKY": "07:50",
    "KOA": "07:30",
    "녹색": "07:30",
    "녹색천막": "07:30",
};

const getPickupSortKey = (location: string | null) => {
    if (!location) return "99:99"; // End of list
    // Try exact match
    if (PICKUP_TIMES[location]) return PICKUP_TIMES[location];

    // Check if location starts with known key (handling potential variations)
    const knownKey = Object.keys(PICKUP_TIMES).find(key => location.includes(key));
    return knownKey ? PICKUP_TIMES[knownKey] : "99:99";
};

// Initial Vehicle State structure - defined outside component to maintain stable reference
const initialVehiclesState: VehicleState = {
    "unassigned": { id: "unassigned", name: "미배정 명단", type: "company", maxPax: 999, driverId: null, items: [] },
    "vehicle-1": { id: "vehicle-1", name: "1호차", type: "company", maxPax: 15, driverId: null, items: [] },
    "vehicle-2": { id: "vehicle-2", name: "2호차", type: "company", maxPax: 15, driverId: null, items: [] },
    "vehicle-3": { id: "vehicle-3", name: "3호차", type: "company", maxPax: 15, driverId: null, items: [] },
    "personal-1": { id: "personal-1", name: "개인차량", type: "personal", maxPax: 999, driverId: null, items: [] },
};

function createFreshVehicleState(): VehicleState {
    return JSON.parse(JSON.stringify(initialVehiclesState));
}

// 직접입력 기사님은 drivers 테이블에 없어서 화면에서는 "custom:이름"을 id로 쓴다.
const CUSTOM_PREFIX = "custom:";
function statusDriverId(s: { driver_id: string | null; driver_name?: string | null }): string | null {
    return s.driver_id ?? (s.driver_name ? CUSTOM_PREFIX + s.driver_name : null);
}

function distributeReservationsToState(resData: Reservation[], state: VehicleState) {
    const unassignedItems: Reservation[] = [];

    resData.forEach((res: Reservation) => {
        const splits = parseSplitPickup(res.pickup_location);
        if (splits && splits.length >= 2) {
            let vData: Record<string, {v: string, o: number}> = {};
            if (res.vehicle_id && res.vehicle_id.startsWith('{')) {
                try { vData = JSON.parse(res.vehicle_id); } catch(e){}
            } else if (res.vehicle_id) {
                // Legacy format: one assigned vehicle for all splits
                splits.forEach((_, i) => vData[i.toString()] = { v: res.vehicle_id as string, o: res.vehicle_order ?? 999 });
            }

            splits.forEach((splitGrp, i) => {
                const splitRes = {
                    ...res,
                    id: `${res.id}__split__${i}`,
                    pickup_location: splitGrp.pickup,
                    pax: splitGrp.pax + "명",
                    name: splitGrp.name,
                } as any;
                
                const assignment = vData[i.toString()] || { v: 'unassigned', o: 999 };
                splitRes.vehicle_id = assignment.v;
                splitRes.vehicle_order = assignment.o;

                const vId = splitRes.vehicle_id;
                if (state[vId]) state[vId].items.push(splitRes);
                else unassignedItems.push(splitRes);
            });
        } else {
            const vId = res.vehicle_id || 'unassigned';
            if (state[vId]) state[vId].items.push(res);
            else unassignedItems.push(res);
        }
    });

    if (unassignedItems.length > 0) {
        state.unassigned.items.push(...unassignedItems);
    }
}

export default function VehiclePage() {
    const [reservations, setReservations] = useState<Reservation[]>([]);
    const [drivers, setDrivers] = useState<Driver[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedOption, setSelectedOption] = useState<string>("1부");
    const [selectedDate, setSelectedDate] = useState<string>(getHawaiiTomorrowStr());
    const [activeId, setActiveId] = useState<string | null>(null);

    const [isSharing, setIsSharing] = useState(false);
    const [readyShareFiles, setReadyShareFiles] = useState<{files: File[], title: string, text: string} | null>(null);

    const [driverDropdownOpen, setDriverDropdownOpen] = useState(false);
    const [selectedDriverForShare, setSelectedDriverForShare] = useState<string | null>(null);

    const [vehicles, setVehicles] = useState<VehicleState>(createFreshVehicleState);
    const [bulkData, setBulkData] = useState<Record<string, VehicleState>>({});

    const [tourSettings, setTourSettings] = useState<TourSetting[]>([]);
    useEffect(() => {
        supabase.from('tour_settings').select('*').order('display_order').then(({ data }) => {
            if (data) {
                setTourSettings(data);
                // Auto-select first active option if current isn't in DB yet
                const active = getDisplayOrder(data);
                if (active.length > 0 && !active.includes(selectedOption)) {
                    setSelectedOption(active[0]);
                }
            }
        });
    }, [selectedOption]);

    const dynamicOptions = useMemo(() => {
        const list = getDisplayOrder(tourSettings);
        return list.length > 0 ? list : ['1부', '2부', '3부'];
    }, [tourSettings]);

    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: {
                distance: 5,
            },
        }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    );




    // Fetch Drivers
    const fetchDrivers = async () => {
        const { data } = await supabase.from('drivers').select('*').order('created_at');
        if (data) setDrivers(data);
    };

    // Compute assigned drivers from bulkData
    const assignedDriverIds = useMemo(() => {
        const ids = new Set<string>();
        Object.values(bulkData).forEach(vState => {
            Object.values(vState).forEach(v => {
                if (v.driverId) ids.add(v.driverId);
            });
        });
        return ids;
    }, [bulkData]);

    // DB drivers + 직접입력 names in use, so lookups, select options and sharing treat them alike
    const allDrivers = useMemo(() => {
        const ids = new Set(assignedDriverIds);
        Object.values(vehicles).forEach(v => { if (v.driverId) ids.add(v.driverId); });
        const custom = [...ids].filter(id => id.startsWith(CUSTOM_PREFIX))
            .map(id => ({ id, name: id.slice(CUSTOM_PREFIX.length) }));
        return [...drivers, ...custom];
    }, [drivers, vehicles, assignedDriverIds]);

    const assignedDrivers = useMemo(() => {
        return allDrivers.filter(d => assignedDriverIds.has(d.id));
    }, [allDrivers, assignedDriverIds]);

    const fetchData = useCallback(async () => {
        setLoading(true);
        try {
            // A. Fetch Reservations for Date
            const { data: resData, error: resError } = await supabase
                .from("reservations")
                .select("*")
                .eq("tour_date", selectedDate)
                .neq("status", "취소");

            if (resError) throw resError;

            // Map and filter reservations according to display settings
            const activeResData = (resData || []).filter((res: Reservation) => {
                return getOptionGroupKey(res.option, tourSettings) === selectedOption;
            });

            // B. Fetch Driver Assignments from daily_vehicle_status
            const { data: statusData, error: statusError } = await supabase
                .from("daily_vehicle_status")
                .select("*")
                .eq("date", selectedDate)
                .eq("option", selectedOption);

            if (statusError) throw statusError;

            // C. Construct State
            const state = createFreshVehicleState();

            // Apply Driver Assignments
            if (statusData) {
                statusData.forEach((status: any) => {
                    if (state[status.vehicle_id]) {
                        state[status.vehicle_id].driverId = statusDriverId(status);
                    }
                });
            }

            // Distribute Reservations
            distributeReservationsToState(activeResData, state);

            // Sort items in each vehicle
            Object.keys(state).forEach(key => {
                if (key === 'unassigned') {
                    state[key].items.sort((a: Reservation, b: Reservation) => {
                        // If both have a valid vehicle_order (not null/undefined), sort by it
                        const oA = a.vehicle_order ?? 999;
                        const oB = b.vehicle_order ?? 999;
                        if (oA !== 999 && oB !== 999) {
                            return oA - oB;
                        }
                        // Fallback: sort by pickup time
                        const timeA = getPickupSortKey(a.pickup_location);
                        const timeB = getPickupSortKey(b.pickup_location);
                        if (timeA !== timeB) return timeA.localeCompare(timeB);
                        return (a.pickup_location || "").localeCompare(b.pickup_location || "");
                    });
                } else {
                    // Use ?? 999 (NOT || 999) so vehicle_order=0 is preserved correctly
                    state[key].items.sort((a: Reservation, b: Reservation) => (a.vehicle_order ?? 999) - (b.vehicle_order ?? 999));
                }
            });

            // Sort items in each vehicle

            setVehicles(state);

        } catch (error) {
            console.error("Error fetching vehicle data:", error);
        } finally {
            setLoading(false);
        }
    }, [selectedDate, selectedOption]);

    useEffect(() => {
        fetchData();
        fetchDrivers();
    }, [fetchData]);


    // Save Driver Assignment
    const handleDriverChange = useCallback(async (vehicleId: string, driverId: string) => {
        // 직접입력: reuse a same-name driver, otherwise keep the name on this assignment only
        // (drivers 목록에는 넣지 않는다)
        if (driverId === "__custom__") {
            const name = prompt("기사님 성함 입력")?.trim();
            if (!name) return;
            driverId = drivers.find(d => d.name === name)?.id ?? CUSTOM_PREFIX + name;
        }
        const isCustom = driverId.startsWith(CUSTOM_PREFIX);

        // Optimistic UI Update
        setVehicles(prev => ({
            ...prev,
            [vehicleId]: { ...prev[vehicleId], driverId }
        }));

        try {
            // UPSERT to daily_vehicle_status
            const { error } = await supabase
                .from("daily_vehicle_status")
                .upsert({
                    date: selectedDate,
                    option: selectedOption,
                    vehicle_id: vehicleId,
                    driver_id: isCustom ? null : driverId || null,
                    driver_name: isCustom ? driverId.slice(CUSTOM_PREFIX.length) : null,
                }, { onConflict: 'date, option, vehicle_id' });

            if (error) throw error;
        } catch (error) {
            console.error("Error saving driver:", error);
            alert("기사 배정 저장 실패");
            fetchData(); // Revert on error
        }
    }, [selectedDate, selectedOption, fetchData, drivers]);

    // ... (Handlers)

    // ...

    // Render part update to use memoized callback


    const handleOptionChange = (newOption: string) => {
        if (newOption === selectedOption) return;
        setSelectedOption(newOption);
    };

    const handleDateChange = (newDate: string) => {
        if (newDate === selectedDate) return;
        setSelectedDate(newDate);
    };

    // Actually, fetchAllOptionsData is for export and needs to fetch *all* options.
    // We can refactor it to fetch all 3 options from DB similarly.
    const fetchAllOptionsData = async () => {
        setLoading(true);
        const targetOptions = dynamicOptions;
        const newBulkData: Record<string, VehicleState> = {};

        try {
            // 1. Fetch Reservations
            const { data: allRes, error: resError } = await supabase
                .from("reservations")
                .select("*")
                .eq("tour_date", selectedDate)
                .neq("status", "취소");
            if (resError) throw resError;

            // 2. Fetch Drivers Status
            const { data: allStatus, error: statusError } = await supabase
                .from("daily_vehicle_status")
                .select("*")
                .eq("date", selectedDate); // Fetch for all options of that date
            if (statusError) throw statusError;

            // 3. Build Data
            targetOptions.forEach(opt => {
                // IMPORTANT: For the currently selected option, use the local React state directly 
                // so we don't miss any drag-and-drop changes that haven't been saved to the DB yet.
                if (opt === selectedOption) {
                    // Deep clone the current state to avoid reference issues
                    newBulkData[opt] = JSON.parse(JSON.stringify(vehicles));
                    return;
                }

                const state = createFreshVehicleState();

                // Drivers
                const optStatus = allStatus?.filter(s => s.option === opt) || [];
                optStatus.forEach((s: any) => {
                    if (state[s.vehicle_id]) state[s.vehicle_id].driverId = statusDriverId(s);
                });

                // Reservations
                const optRes = allRes?.filter(r => getOptionGroupKey(r.option, tourSettings) === opt) || [];
                distributeReservationsToState(optRes, state);

                // Sort
                Object.keys(state).forEach(key => {
                    const items = state[key].items;
                    if (key === 'unassigned') {
                        items.sort((a: Reservation, b: Reservation) => {
                            const oA = a.vehicle_order ?? 999;
                            const oB = b.vehicle_order ?? 999;
                            if (oA !== 999 && oB !== 999) {
                                return oA - oB;
                            }
                            const timeA = getPickupSortKey(a.pickup_location);
                            const timeB = getPickupSortKey(b.pickup_location);
                            if (timeA !== timeB) return timeA.localeCompare(timeB);
                            return (a.pickup_location || "").localeCompare(b.pickup_location || "");
                        });
                    } else {
                        // Use ?? 999 (NOT || 999) so vehicle_order=0 is preserved correctly
                        items.sort((a: Reservation, b: Reservation) => (a.vehicle_order ?? 999) - (b.vehicle_order ?? 999));
                    }
                });

                newBulkData[opt] = state;
            });

            setBulkData(newBulkData);
            return newBulkData;

        } catch (error) {
            console.error("Bulk fetch error", error);
            return {};
        } finally {
            setLoading(false);
        }
    };


    // DnD Handlers
    const findContainerInState = (id: string, state: VehicleState): string | undefined => {
        if (id in state) return id;
        return Object.keys(state).find((key) =>
            state[key].items.some((item) => item.id === id)
        );
    };

    const findContainer = (id: string): string | undefined => {
        return findContainerInState(id, vehicles);
    };

    const handleDragStart = (event: DragStartEvent) => {
        setActiveId(event.active.id as string);
    };

    const handleDragOver = (event: DragOverEvent) => {
        const { active, over } = event;
        const overId = over?.id;

        if (!overId || active.id === overId) return;

        setVehicles((prev) => {
            const activeContainer = findContainerInState(active.id as string, prev);
            const overContainer = (overId as string in prev)
                ? (overId as string)
                : findContainerInState(overId as string, prev);

            if (!activeContainer || !overContainer || activeContainer === overContainer) {
                return prev;
            }

            const activeItems = prev[activeContainer].items;
            const overItems = prev[overContainer].items;
            const activeIndex = activeItems.findIndex((item) => item.id === active.id);

            // Guard: item not found (already moved by a previous event)
            if (activeIndex === -1) return prev;

            // Guard: item already exists in overContainer (moved by a prior dragOver)
            if (overItems.some((item) => item.id === active.id)) return prev;

            const activeItem = activeItems[activeIndex];
            if (!activeItem) return prev;

            let newIndex: number;
            if ((overId as string) in prev) {
                // Dropping onto the container itself → append to end
                newIndex = overItems.length;
            } else {
                const overIndex = overItems.findIndex((item) => item.id === overId);
                const isBelowOverItem =
                    over &&
                    active.rect.current.translated &&
                    active.rect.current.translated.top >
                    over.rect.top + over.rect.height;

                const modifier = isBelowOverItem ? 1 : 0;
                newIndex = overIndex >= 0 ? overIndex + modifier : overItems.length;
            }

            // Clamp index to valid bounds
            newIndex = Math.max(0, Math.min(newIndex, overItems.length));

            const newActiveItems = activeItems.filter((item) => item.id !== active.id);
            const newOverItems = [
                ...overItems.slice(0, newIndex),
                activeItem,
                ...overItems.slice(newIndex),
            ];

            return {
                ...prev,
                [activeContainer]: {
                    ...prev[activeContainer],
                    items: newActiveItems,
                },
                [overContainer]: {
                    ...prev[overContainer],
                    items: newOverItems,
                },
            };
        });
    };

    const handleDragEnd = async (event: DragEndEvent) => {
        const { active, over } = event;

        setActiveId(null);

        if (!over) return;

        // Use functional setState to get fresh state and avoid stale closures
        let updatesForDB: { id: string; vehicle_id: string | null; vehicle_order: number }[] = [];

        setVehicles((prev) => {
            const activeContainer = findContainerInState(active.id as string, prev);
            const overContainer = (over.id as string in prev)
                ? (over.id as string)
                : findContainerInState(over.id as string, prev);

            if (!activeContainer || !overContainer) return prev;

            // Deep clone to avoid mutating state
            const newState: VehicleState = {};
            for (const key of Object.keys(prev)) {
                newState[key] = {
                    ...prev[key],
                    items: [...prev[key].items],
                };
            }

            if (activeContainer === overContainer) {
                // Same container reorder
                const items = newState[activeContainer].items;
                const activeIndex = items.findIndex((item) => item.id === active.id);
                const overIndex = items.findIndex((item) => item.id === over.id);

                if (activeIndex === -1) return prev; // Item not found
                if (overIndex === -1 && !(over.id as string in prev)) return prev;

                const targetIndex = overIndex >= 0 ? overIndex : items.length - 1;

                if (activeIndex !== targetIndex) {
                    newState[activeContainer].items = arrayMove(items, activeIndex, targetIndex);
                }
            } else {
                // Cross-container move
                const sourceItems = newState[activeContainer].items;
                const activeIndex = sourceItems.findIndex((item) => item.id === active.id);

                if (activeIndex === -1) return prev; // Item already moved by dragOver

                const [movedItem] = sourceItems.splice(activeIndex, 1);

                const destItems = newState[overContainer].items;
                let insertIndex: number;

                if ((over.id as string) in prev) {
                    // Dropped on the container itself
                    insertIndex = destItems.length;
                } else {
                    const overIndex = destItems.findIndex((item) => item.id === over.id);
                    insertIndex = overIndex >= 0 ? overIndex : destItems.length;
                }

                // Clamp
                insertIndex = Math.max(0, Math.min(insertIndex, destItems.length));
                destItems.splice(insertIndex, 0, movedItem);
            }

            // Build DB updates from the new state
            // To correctly save split items, we scan all items, grouping split siblings back into their base id
            const allItems = Object.values(newState).flatMap(c => c.items.map((item, idx) => ({ ...item, _current_cId: c.id, _current_idx: idx })));
            
            const updatesMap = new Map<string, { id: string; vehicle_id: string | null; vehicle_order: number }>();
            const splitMap = new Map<string, Record<string, { v: string, o: number }>>();

            allItems.forEach(item => {
                const cId = (item as any)._current_cId;
                const idx = (item as any)._current_idx;
                const isSplit = String(item.id).includes('__split__');
                
                if (isSplit) {
                    const [baseId, splitIndex] = String(item.id).split('__split__');
                    if (!splitMap.has(baseId)) splitMap.set(baseId, {});
                    splitMap.get(baseId)![splitIndex] = { v: cId === 'unassigned' ? null : cId, o: idx } as any;
                } else {
                    updatesMap.set(item.id, {
                        id: item.id,
                        vehicle_id: cId === 'unassigned' ? null : cId,
                        vehicle_order: idx
                    });
                }
            });

            // Convert split maps to JSON strings
            for (const [baseId, assignments] of splitMap.entries()) {
                updatesMap.set(baseId, {
                    id: baseId,
                    vehicle_id: JSON.stringify(assignments),
                    vehicle_order: 999 // Base order doesn't matter, it's inside the JSON
                });
            }

            // Upsert items that belong to the containers that just updated (including their split siblings)
            const containersToUpdate = Array.from(new Set([activeContainer, overContainer]));
            const baseIdsToUpdate = new Set<string>();
            
            containersToUpdate.forEach(cId => {
                newState[cId].items.forEach(item => {
                    const baseId = String(item.id).split('__split__')[0];
                    baseIdsToUpdate.add(baseId);
                });
            });

            const updates: { id: string; vehicle_id: string | null; vehicle_order: number }[] = [];
            baseIdsToUpdate.forEach(id => {
                if (updatesMap.has(id)) {
                    updates.push(updatesMap.get(id)!);
                }
            });

            updatesForDB = updates;
            return newState;
        });

        // Persist to DB (after state update)
        // Use setTimeout to ensure we read the updates captured from the setState callback
        setTimeout(async () => {
            if (updatesForDB.length > 0) {
                try {
                    const { error } = await supabase
                        .from('reservations')
                        .upsert(updatesForDB, { onConflict: 'id' });
                    if (error) {
                        console.error("Error saving drag:", error);
                    }
                } catch (err) {
                    console.error("Error persisting drag changes:", err);
                }
            }
        }, 0);
    };



    // Helper to get active item details for overlay
    const getActiveItem = () => {
        if (!activeId) return null;
        const container = findContainer(activeId);
        if (!container) return null;
        return vehicles[container].items.find(i => i.id === activeId);
    };

    // Export Logic
    const handleDownloadImage = async () => {
        // Target the NEW hidden table container for current option
        const element = document.getElementById(`export-container-current`);
        if (!element) return;

        try {
            const dataUrl = await toPng(element, { 
                cacheBust: true, 
                backgroundColor: '#000000',
                pixelRatio: 1.5 // Optimize resolution for faster rendering
            }); 
            const link = document.createElement('a');
            link.href = dataUrl;
            link.download = `vehicle-list-${selectedOption}.png`;
            link.click();
        } catch (err) {
            console.error("Export failed", err);
            alert("이미지 저장에 실패했습니다.");
        }
    };

    const handleCopyToClipboard = async () => {
        // Format text as "Vehicle Name: \n - Pickup (Name/Pax) \n ..."
        let text = `[${selectedOption} 배차 명단]\n\n`;

        // Defined order
        const exportOrder = ['vehicle-1', 'vehicle-2', 'vehicle-3', 'personal-1'];

        exportOrder.forEach(key => {
            const v = vehicles[key];
            if (v.items.length === 0) return;

            // 취소·취소요청은 명단에 올리지 않는다.
            const items = v.items.filter(item => isInManifest(item.status));
            if (items.length === 0) return;

            const driverName = v.driverId ? allDrivers.find(d => d.id === v.driverId)?.name : "미지정";
            text += `🔹 ${v.name} (${driverName})\n`;
            items.forEach(item => {
                text += `  ${item.pickup_location} | ${item.name} | ${item.pax?.replace("명", "")}명 | ${item.contact}\n`;
            });
            text += '\n';
        });

        const unassigned = vehicles['unassigned'].items.filter(item => isInManifest(item.status));
        if (unassigned.length > 0) {
            text += `Please Note: 미배정 ${unassigned.length}팀 있음\n`;
        }

        // 여기까지 문자열만 만들고 클립보드에 쓰지 않아서 버튼이 아무 동작도 하지 않았다.
        try {
            await navigator.clipboard.writeText(text);
            alert('배차 명단이 복사되었습니다. (취소/취소요청 제외)');
        } catch (err) {
            console.error('클립보드 복사 실패:', err);
            alert('클립보드 복사에 실패했습니다.');
        }
    };

    const handleKakaoShare = async () => {
        setIsSharing(true);
        try {
            const rawData = await fetchAllOptionsData();
            const data = { ...rawData, [selectedOption]: vehicles };

            // Wait slightly for React to render the hidden containers with the new bulkData
            await new Promise(resolve => setTimeout(resolve, 100));

            const files: File[] = [];
            const options = dynamicOptions;

            const elementsToCapture = [];
            for (const opt of options) {
                const vehicleState = data[opt];
                if (!vehicleState) continue;

                const hasAssignments = ['vehicle-1', 'vehicle-2', 'vehicle-3', 'personal-1'].some(key =>
                    vehicleState[key]?.items.length > 0
                );

                if (hasAssignments) {
                    elementsToCapture.push(opt);
                }
            }
            
            if (elementsToCapture.length === 0) {
                alert("배정된 명단이 없어 공유할 파일이 없습니다.");
                return;
            }

            // Wait for elements to be present in DOM (max 10 retries / 0.5 sec)
            for (const opt of elementsToCapture) {
                let retries = 0;
                while (!document.getElementById(`export-container-${opt}`) && retries < 10) {
                    await new Promise(r => setTimeout(r, 50));
                    retries++;
                }
            }

            // Extra wait to ensure styles and images are fully applied
            await new Promise(r => requestAnimationFrame(r));
            await new Promise(r => setTimeout(r, 100));

            // files array is already declared at the top of the function
            for (const opt of elementsToCapture) {
                const element = document.getElementById(`export-container-${opt}`);
                if (element) {
                    try {
                        const dataUrl = await toPng(element, { 
                            cacheBust: true, 
                            backgroundColor: '#000000',
                            pixelRatio: 2,
                            skipFonts: true
                        });
                        const blob = await (await fetch(dataUrl)).blob();
                        const file = new File([blob], `${selectedDate}_${opt}_배차명단.png`, { type: 'image/png' });
                        files.push(file);

                        // Yield to browser
                        await new Promise(r => setTimeout(r, 300));
                    } catch (e: any) {
                        console.error(`Failed to generate image for ${opt}`, e);
                        alert(`[${opt}] 이미지 생성 에러: ` + (e?.message || String(e)));
                    }
                }
            }
            
            if (files.length === 0) {
                alert("이미지 생성에 실패했습니다.");
                return;
            }

            // Detect Mobile Device
            const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

            if (isMobile) {
                // To bypass user gesture expiry on mobile, we show a button for the user to click synchronously
                setReadyShareFiles({
                    files,
                    title: `${selectedDate} 차량 배차 명단`,
                    text: `${selectedDate} 차량 배차 명단입니다.`
                });
            } else {
                // Desktop: Force Download immediately
                if (confirm(`총 ${files.length}개의 배정된 명단 이미지를 다운로드합니다.\n(다운로드 후 카톡으로 드래그 하세요)`)) {
                    files.forEach(file => {
                        const link = document.createElement('a');
                        link.href = URL.createObjectURL(file);
                        link.download = file.name;
                        document.body.appendChild(link);
                        link.click();
                        document.body.removeChild(link);
                    });
                }
            }
        } catch (err) {
            console.error("Kakao share error", err);
            alert("공유 처리 중 오류가 발생했습니다.");
        } finally {
            setIsSharing(false);
        }
    };

    const handleOpenDriverDropdown = async () => {
        if (!driverDropdownOpen) {
            setDriverDropdownOpen(true);
            await fetchAllOptionsData(); // Make sure bulkData is fresh
        } else {
            setDriverDropdownOpen(false);
        }
    };

    const handleShareDriver = async (driverId: string) => {
        setDriverDropdownOpen(false);
        setIsSharing(true);
        setSelectedDriverForShare(driverId);
        
        try {
            const files: File[] = [];
            const elementsToCapture = [];

            for (const opt of dynamicOptions) {
                const isAssignedInOpt = Object.values(bulkData[opt] || {}).some(v => v.driverId === driverId && v.items.length > 0);
                if (isAssignedInOpt) {
                    elementsToCapture.push(opt);
                }
            }

            if (elementsToCapture.length === 0) {
                alert("해당 기사님에게 배정된 명단이 없습니다.");
                setSelectedDriverForShare(null);
                setIsSharing(false);
                return;
            }

            // Wait for React to render the driver-specific export containers
            for (const opt of elementsToCapture) {
                let retries = 0;
                while (!document.getElementById(`export-driver-container-${opt}`) && retries < 10) {
                    await new Promise(r => setTimeout(r, 50));
                    retries++;
                }
            }

            // Extra wait to ensure styles and images are fully applied
            await new Promise(r => requestAnimationFrame(r));
            await new Promise(r => setTimeout(r, 100));

            // files array is already declared at the top of the function
            for (const opt of elementsToCapture) {
                const element = document.getElementById(`export-driver-container-${opt}`);
                if (element) {
                    try {
                        const dataUrl = await toPng(element, { 
                            cacheBust: true, 
                            backgroundColor: '#000000',
                            pixelRatio: 2,
                            skipFonts: true
                        });
                        const blob = await (await fetch(dataUrl)).blob();
                        const file = new File([blob], `${selectedDate}_${opt}_배차명단.png`, { type: 'image/png' });
                        files.push(file);

                        // Yield to browser
                        await new Promise(r => setTimeout(r, 300));
                    } catch (e: any) {
                        console.error(`Failed to generate driver image for ${opt}`, e);
                        alert(`[${opt}] 기사 이미지 생성 에러: ` + (e?.message || String(e)));
                    }
                }
            }

            if (files.length === 0) {
                alert("해당 기사님에게 배정된 명단 생성에 실패했습니다.");
                setSelectedDriverForShare(null);
                setIsSharing(false);
                return;
            }

            // Share Logic
            const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
            const driverName = allDrivers.find(d => d.id === driverId)?.name || '기사님';

            if (isMobile) {
                setReadyShareFiles({
                    files,
                    title: `${selectedDate} ${driverName} 기사님 배차 명단`,
                    text: `${selectedDate} ${driverName} 기사님 배차 명단입니다.`
                });
            } else {
                if (confirm(`${driverName} 기사님의 배차 명단 이미지 ${files.length}장을 다운로드합니다.`)) {
                    files.forEach(file => {
                        const link = document.createElement('a');
                        link.href = URL.createObjectURL(file);
                        link.download = file.name;
                        document.body.appendChild(link);
                        link.click();
                        document.body.removeChild(link);
                    });
                }
            }
            setSelectedDriverForShare(null); // Clean up
        } catch(err) {
            console.error("Driver share error", err);
            alert("기사 공유 처리 중 오류가 발생했습니다.");
            setSelectedDriverForShare(null);
        } finally {
            setIsSharing(false);
        }
    };

    return (
        <div className="flex flex-col h-full bg-gray-100 p-4 gap-4 overflow-y-auto relative">

            {/* Hidden Export Container for Bulk Processing (Share All) */}
            <div style={{ position: 'absolute', top: -9999, left: -9999 }}>
                {Object.entries(bulkData).map(([opt, vState]) => (
                    <div key={opt} id={`export-container-${opt}`}>
                        <VehicleManifestTable
                            vehicles={vState}
                            drivers={allDrivers}
                            optionName={opt}
                            date={selectedDate}
                        />
                    </div>
                ))}
            </div>

            {/* Hidden Export Container for Single (Download Image) */}
            <div style={{ position: 'absolute', top: -9999, left: -9999 }}>
                <div id="export-container-current">
                    <VehicleManifestTable
                        vehicles={vehicles}
                        drivers={allDrivers}
                        optionName={selectedOption}
                        date={selectedDate}
                    />
                </div>
            </div>

            {/* Hidden Export Container for Driver Specific Share */}
            <div style={{ position: 'absolute', top: -9999, left: -9999 }}>
                {selectedDriverForShare && Object.entries(bulkData).map(([opt, vState]) => (
                    <div key={`driver-export-${opt}`} id={`export-driver-container-${opt}`}>
                        <VehicleManifestTable
                            vehicles={vState}
                            drivers={allDrivers}
                            optionName={opt}
                            date={selectedDate}
                            targetDriverId={selectedDriverForShare}
                        />
                    </div>
                ))}
            </div>

            {/* Sticky Action Bar */}
            <div className="sticky top-0 z-10 bg-white p-2 rounded-lg shadow-sm flex flex-wrap items-center gap-2 justify-between shrink-0">
                
                {/* Left side: Driver Share */}
                <div className="relative">
                    <button
                        onClick={handleOpenDriverDropdown}
                        className="flex items-center gap-1 px-3 py-2 lg:px-6 lg:py-3 bg-blue-600 text-white rounded text-xs lg:text-base font-bold hover:bg-blue-700 transition"
                    >
                        <Share2 size={14} className="lg:w-5 lg:h-5" />
                        <span className="lg:hidden">기사 공유</span>
                        <span className="hidden lg:inline">기사님 명단 공유</span>
                    </button>
                    {driverDropdownOpen && (
                        <div className="absolute top-full left-0 mt-1 bg-white border border-gray-200 shadow-xl rounded-lg p-2 z-50 min-w-[180px] max-h-64 overflow-y-auto">
                            {assignedDrivers.length === 0 ? (
                                <div className="text-sm text-gray-500 p-2 text-center whitespace-nowrap">배정된 기사님이 없습니다.</div>
                            ) : (
                                assignedDrivers.map(d => (
                                    <button
                                        key={d.id}
                                        onClick={() => handleShareDriver(d.id)}
                                        className="w-full text-left px-4 py-3 hover:bg-blue-50 text-gray-800 font-bold border-b border-gray-100 last:border-0 rounded whitespace-nowrap"
                                    >
                                        {d.name} 기사님
                                    </button>
                                ))
                            )}
                        </div>
                    )}
                </div>

                {/* Right side: Existing buttons */}
                <div className="flex flex-wrap gap-2 justify-end">
                    <button
                        onClick={handleCopyToClipboard}
                        className="flex items-center gap-1 px-3 py-2 lg:px-6 lg:py-3 bg-yellow-400 text-black rounded text-xs lg:text-base font-bold hover:bg-yellow-500 transition"
                    >
                        <Copy size={14} className="lg:w-5 lg:h-5" />
                        <span className="lg:hidden">복사</span>
                        <span className="hidden lg:inline">텍스트로 복사</span>
                    </button>
                    <button
                        onClick={handleDownloadImage}
                        className="flex items-center gap-1 px-3 py-2 lg:px-6 lg:py-3 bg-green-600 text-white rounded text-xs lg:text-base font-bold hover:bg-green-700 transition"
                    >
                        <Download size={14} className="lg:w-5 lg:h-5" />
                        <span className="lg:hidden">저장</span>
                        <span className="hidden lg:inline">이미지 저장</span>
                    </button>
                    <button
                        onClick={handleKakaoShare}
                        className="flex items-center gap-1 px-3 py-2 lg:px-6 lg:py-3 bg-yellow-300 text-black rounded text-xs lg:text-base font-bold hover:bg-yellow-400 transition"
                    >
                        <Share2 size={14} className="lg:w-5 lg:h-5" />
                        <span className="lg:hidden">전체 공유</span>
                        <span className="hidden lg:inline">전체 명단 공유</span>
                    </button>
                </div>
            </div>

            {/* Header Section */}
            <div className="bg-white p-3 rounded-lg shadow-sm shrink-0">
                <div className="flex flex-col gap-2">
                    <div className="flex justify-between items-center gap-2">
                        <h1 className="text-lg lg:text-3xl font-bold text-gray-800 whitespace-nowrap">
                            차량 배차 <span className="text-sm lg:text-2xl font-normal lg:font-extrabold text-gray-500 lg:text-gray-800">{getKoreanDay(selectedDate)}</span>
                        </h1>
                        <div className="w-32 lg:w-48">
                            <DatePicker
                                value={selectedDate}
                                onChange={handleDateChange}
                            />
                        </div>
                    </div>

                    {/* Option Dropdown */}
                    <div className="flex items-center gap-2">
                        <label className="text-sm lg:text-lg font-bold text-gray-700">시간/옵션:</label>
                        <select
                            value={selectedOption}
                            onChange={(e) => handleOptionChange(e.target.value)}
                            className="flex-1 p-2 border border-gray-300 rounded text-sm lg:text-lg font-bold"
                        >
                            {dynamicOptions.map(opt => (
                                <option key={opt} value={opt}>{opt}</option>
                            ))}
                        </select>
                    </div>
                </div>


                <div className="w-full">
                    <DriverManager drivers={drivers} onDriversChange={setDrivers} />
                </div>
            </div>

            <DndContext
                sensors={sensors}
                collisionDetection={closestCorners}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragEnd={handleDragEnd}
            >
                {/* Main Content Area */}
                {/* Let content expand naturally for scrolling */}
                <div className="flex flex-col lg:flex-row flex-1 min-h-0 gap-4">

                    {/* Left: Unassigned List */}
                    <div className="shrink-0 lg:w-1/4">
                        <UnassignedDropZone
                            items={vehicles.unassigned.items}
                            id="unassigned"
                            totalPax={calculateTotalPax(vehicles.unassigned.items)}
                        />
                    </div>

                    {/* Right: Vehicle Assignment Area */}
                    <div className="flex-1 flex flex-col gap-4 min-h-0">
                        <div id="vehicle-export-area" className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-4 gap-4">
                            {['vehicle-1', 'vehicle-2', 'vehicle-3', 'personal-1'].map(key => (
                                <VehicleDropZone
                                    key={key}
                                    vehicle={vehicles[key]}
                                    drivers={allDrivers}
                                    driverId={vehicles[key].driverId}
                                    items={vehicles[key].items}
                                    onDriverChange={handleDriverChange}
                                    optionName={selectedOption}
                                    dateTitle={`${selectedDate} ${getKoreanDay(selectedDate)}`}
                                />
                            ))}
                        </div>
                    </div>
                </div>

                {/* Footer / Export Actions - Moved to Top */}

                <DragOverlay dropAnimation={dropAnimation}>
                    {activeId ? (
                        <div className="opacity-90 rotate-2 scale-105">
                            {/* Render simple preview */}
                            {(() => {
                                const item = getActiveItem();
                                if (!item) return null;
                                return (
                                    <div className="bg-white p-2 border shadow-lg rounded w-64 flex gap-2 text-sm font-bold">
                                        <span>{item.pickup_location}</span>
                                        <span>{item.name}</span>
                                        <span>{item.pax?.replace(/명/g, '')}명</span>
                                    </div>
                                );
                            })()}
                        </div>
                    ) : null}
                </DragOverlay>

            </DndContext>

            {/* Sharing Loading Overlay */}
            {isSharing && !readyShareFiles && (
                <div className="fixed inset-0 bg-black/50 z-[9999] flex items-center justify-center">
                    <div className="bg-white p-6 rounded-lg shadow-xl flex flex-col items-center gap-4">
                        <div className="animate-spin rounded-full h-12 w-12 border-4 border-blue-500 border-t-transparent"></div>
                        <p className="text-lg font-bold text-gray-800">명단 이미지를 생성하여 공유를 준비중입니다...</p>
                        <p className="text-sm text-gray-500">잠시만 기다려주세요</p>
                    </div>
                </div>
            )}

            {/* Ready to Share Modal (Bypasses mobile user gesture expiry) */}
            {readyShareFiles && (
                <div className="fixed inset-0 bg-black/50 z-[9999] flex items-center justify-center">
                    <div className="bg-white p-6 rounded-lg shadow-xl flex flex-col items-center gap-4 max-w-sm w-full mx-4 animate-in fade-in zoom-in duration-200">
                        <div className="w-16 h-16 bg-green-100 text-green-600 rounded-full flex items-center justify-center mb-2">
                            <Share2 size={32} />
                        </div>
                        <h2 className="text-xl font-bold text-gray-800 text-center">공유 준비 완료!</h2>
                        <p className="text-sm text-gray-600 text-center mb-4">
                            총 {readyShareFiles.files.length}장의 이미지가 성공적으로 생성되었습니다. 아래 버튼을 눌러 카카오톡이나 메시지로 전송하세요.
                        </p>
                        
                        <div className="flex flex-col w-full gap-2">
                            <button 
                                onClick={async () => {
                                    try {
                                        if (navigator.share && navigator.canShare && navigator.canShare({ files: readyShareFiles.files })) {
                                            await navigator.share({
                                                files: readyShareFiles.files,
                                                title: readyShareFiles.title,
                                                text: readyShareFiles.text
                                            });
                                            setReadyShareFiles(null);
                                        } else {
                                            alert("현재 환경에서는 카카오톡 직접 공유를 지원하지 않습니다. 이미지를 다운로드합니다.");
                                            readyShareFiles.files.forEach(file => {
                                                const link = document.createElement('a');
                                                link.href = URL.createObjectURL(file);
                                                link.download = file.name;
                                                document.body.appendChild(link);
                                                link.click();
                                                document.body.removeChild(link);
                                            });
                                            setReadyShareFiles(null);
                                        }
                                    } catch (err: any) {
                                        if (err.name !== 'AbortError') {
                                            console.warn("Share failed", err);
                                        }
                                        // Usually AbortError means user cancelled the share dialog. 
                                        // We close the modal to let them proceed.
                                        setReadyShareFiles(null);
                                    }
                                }}
                                className="w-full py-3 bg-[#FEE500] text-[#000000] font-bold rounded-lg flex items-center justify-center gap-2 shadow-sm hover:bg-[#FADA0A] transition-colors"
                            >
                                <Share2 size={18} />
                                바로 공유하기
                            </button>
                            <button 
                                onClick={() => setReadyShareFiles(null)}
                                className="w-full py-3 bg-gray-100 text-gray-600 font-bold rounded-lg hover:bg-gray-200 transition-colors"
                            >
                                닫기
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div >
    );
}

function UnassignedDropZone({ items, id, totalPax }: { items: Reservation[], id: string, totalPax: number }) {
    const { setNodeRef } = useDroppable({ id });

    // Split items by status
    const confirmedItems = useMemo(() => items.filter(i => i.status === '예약확정'), [items]);
    // '안내필요'·'정원초과' 도 아직 확정 전이라 예약대기와 같은 자리에 둔다.
    // 빠뜨리면 조회는 되는데 어느 목록에도 안 그려져서 배차에서 통째로 사라진다.
    // '확인필요'(취소 메일이 왔지만 전체 취소인지 모르는 건)도 확인 전까지는 태워야 할 손님이다.
    const pendingItems = useMemo(
        () => items.filter(i => i.status === '대기' || i.status === '예약대기' || i.status === '안내필요' || i.status === '정원초과' || i.status === '확인필요'),
        [items],
    );

    // Only pass items that are actually rendered to SortableContext
    const sortableItemIds = useMemo(() => [...confirmedItems, ...pendingItems].map(i => i.id), [confirmedItems, pendingItems]);

    return (
        <div ref={setNodeRef} className="w-full bg-white rounded-lg shadow-sm border flex flex-col min-h-[250px] lg:min-h-[400px]">
            <div className="p-3 border-b bg-gray-50 rounded-t-lg">
                <h3 className="font-bold text-gray-700">명단 리스트 ({items.length}팀 / {totalPax}명)</h3>
                <p className="text-xs text-gray-500">드래그하여 우측 차량에 배정하세요.</p>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
                <SortableContext
                    items={sortableItemIds}
                    strategy={verticalListSortingStrategy}
                >
                    {/* Confirmed List */}
                    {confirmedItems.length > 0 ? (
                        confirmedItems.map((item, index) => (
                            <DraggableBar key={item.id} reservation={item} index={index} />
                        ))
                    ) : (
                        <div className="text-center text-gray-400 py-4 text-xs">확정된 명단이 없습니다.</div>
                    )}

                    {/* Pending List Section */}
                    {pendingItems.length > 0 && (
                        <>
                            <div className="relative flex py-2 items-center">
                                <div className="flex-grow border-t border-gray-300"></div>
                                <span className="flex-shrink-0 mx-2 text-red-500 text-xs font-bold">대기 · 안내필요 명단</span>
                                <div className="flex-grow border-t border-gray-300"></div>
                            </div>
                            {pendingItems.map((item, index) => (
                                <DraggableBar key={item.id} reservation={item} index={items.findIndex(i => i.id === item.id)} />
                            ))}
                        </>
                    )}

                    {items.length === 0 && (
                        <div className="text-center text-gray-400 py-10 text-sm">배정할 명단이 없습니다.</div>
                    )}
                </SortableContext>
            </div>
        </div>
    );
}

// Add CSS for container-scroll if needed or ensure tailwind handles it.
// Default scrollbar styling is nice to have.
