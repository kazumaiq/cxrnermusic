"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import {
  Boxes,
  Coins,
  History,
  HelpCircle,
  Percent,
  Sparkles,
  Pin,
  Eye,
  User,
  Award,
  Volume2,
  VolumeX,
  CheckCircle2,
  ArrowRight,
  Gift,
  ShieldCheck,
  Swords,
  Trophy,
  Layers,
  Disc3,
  Users,
  Copy,
  Check,
  Flame,
  Lock,
} from "lucide-react";
import type {
  DropCaseConfig,
  DropInventoryItem,
  DropHistoryEntry,
  DropPityState,
  DropProgressionSummary,
  ItemRarity,
} from "@/lib/ecosystemTypes";
import {
  DROP_CASES,
  DROP_SPECIMENS,
  SALVAGE_CXP_BY_RARITY,
  FUSION_NEXT_RARITY,
  COLLECTION_MILESTONES,
  CXP_QUESTS_CATALOG,
  LABEL_PERKS_SHOWCASE,
} from "@/lib/ecosystemTypes";
import SpecimenVisual, { RARITY_THEMES } from "./SpecimenVisual";
import ZipPacket3DViewer from "./ZipPacket3DViewer";
import CaseOpeningModal from "./CaseOpeningModal";
import DropRatesModal from "./DropRatesModal";
import HowToPlayModal from "./HowToPlayModal";
import GetCxpModal from "./GetCxpModal";
import DropHistoryModal from "./DropHistoryModal";
import ItemInspectModal from "./ItemInspectModal";
import OnboardingTourModal from "./OnboardingTourModal";
import BeatCalibrationGame from "./BeatCalibrationGame";
import { playClickSound, isSfxEnabled, setSfxEnabled } from "@/lib/soundFX";

type ArenaTab = "play" | "earn" | "battle" | "inventory" | "collection";

interface DropGameArenaProps {
  initialItems: DropInventoryItem[];
  initialBalance: number;
  initialHistory: DropHistoryEntry[];
  initialProgression?: DropProgressionSummary | null;
  username: string;
  isLoggedIn: boolean;
  defaultTab?:
    | "play"
    | "earn"
    | "battle"
    | "inventory"
    | "collection"
    | "prizes"
    | "fusion"
    | "leaderboard";
}

interface LiveFeedEntry {
  id: string;
  username: string;
  display_name: string;
  is_verified: boolean;
  item_id: string;
  item_name: string;
  specimen_code: string;
  collection_name: string;
  rarity: ItemRarity;
  serial_number: number;
  image_url: string;
  description: string;
  case_name: string;
}

interface DailyScanState {
  canClaimToday: boolean;
  currentStreak: number;
  nextStreakDay: number;
  lastClaimedDate: string | null;
  totalScans: number;
  rewardsSchedule: Array<{ day: number; cxp: number; bonusItem?: boolean }>;
}

const DEFAULT_PITY: DropPityState = {
  rareCounter: 0,
  epicCounter: 0,
  totalOpened: 0,
  rareThreshold: 5,
  epicThreshold: 10,
};

function normalizeInitialTab(tab?: DropGameArenaProps["defaultTab"]): ArenaTab {
  if (tab === "earn") return "earn";
  if (tab === "battle") return "battle";
  if (tab === "inventory" || tab === "fusion") return "inventory";
  if (tab === "collection" || tab === "prizes" || tab === "leaderboard") return "collection";
  return "play";
}

export default function DropGameArena({
  initialItems,
  initialBalance,
  initialHistory,
  initialProgression = null,
  username,
  isLoggedIn,
  defaultTab = "play",
}: DropGameArenaProps) {
  const [activeTab, setActiveTab] = useState<ArenaTab>(() => normalizeInitialTab(defaultTab));
  const [inventorySubTab, setInventorySubTab] = useState<"items" | "fusion">(
    defaultTab === "fusion" ? "fusion" : "items"
  );
  const [items, setItems] = useState<DropInventoryItem[]>(initialItems);
  const [balance, setBalance] = useState<number>(initialBalance);
  const [animatedBalance, setAnimatedBalance] = useState<number>(initialBalance);
  const [sfxOn, setSfxOn] = useState<boolean>(true);
  const [history, setHistory] = useState<DropHistoryEntry[]>(initialHistory);

  // Live Feed, Daily Scan, Progression (Pity/Quests/Milestones/Claims), Fusion Lab, 1v1 Battle
  const [liveFeed, setLiveFeed] = useState<LiveFeedEntry[]>([]);
  const [leaderboard, setLeaderboard] = useState<any[]>([]);
  const [dailyScan, setDailyScan] = useState<DailyScanState | null>(null);
  const [progression, setProgression] = useState<DropProgressionSummary | null>(initialProgression);
  const [isClaimingDaily, setIsClaimingDaily] = useState(false);
  const [claimingMilestone, setClaimingMilestone] = useState<number | null>(null);
  const [isSalvagingDups, setIsSalvagingDups] = useState(false);
  const [fusionRarity, setFusionRarity] = useState<"common" | "rare" | "epic" | "legendary">(
    "common"
  );
  const [selectedFusionIds, setSelectedFusionIds] = useState<string[]>([]);
  const [isFusing, setIsFusing] = useState(false);
  const [promoCodeInput, setPromoCodeInput] = useState("");
  const [isClaimingPromo, setIsClaimingPromo] = useState(false);
  const [giftShareUrl, setGiftShareUrl] = useState<string | null>(null);
  const [battleOpponent, setBattleOpponent] = useState("CYBER-BOT // ARCHIVE-09");
  const [isBattling, setIsBattling] = useState(false);
  const [battleResult, setBattleResult] = useState<any | null>(null);
  const [copiedClaimId, setCopiedClaimId] = useState<string | null>(null);

  // Case selection
  const [selectedCaseId, setSelectedCaseId] = useState<string>("case_001_archive");
  const selectedCase = DROP_CASES.find((c) => c.id === selectedCaseId) || DROP_CASES[0];

  // Inventory & Catalog filtering
  const [inventoryRarityFilter, setInventoryRarityFilter] = useState<string>("all");
  const [catalogRarityFilter, setCatalogRarityFilter] = useState<string>("all");

  // Modals state
  const [isOpeningModalOpen, setIsOpeningModalOpen] = useState(false);
  const [isRatesModalOpen, setIsRatesModalOpen] = useState(false);
  const [isHelpModalOpen, setIsHelpModalOpen] = useState(false);
  const [isGetCxpModalOpen, setIsGetCxpModalOpen] = useState(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState(false);
  const [isTourModalOpen, setIsTourModalOpen] = useState(false);
  const [inspectingItem, setInspectingItem] = useState<DropInventoryItem | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const notify = (msg: string, durationMs = 3800) => {
    setStatusNotice(msg);
    window.setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? null : prev));
    }, durationMs);
  };

  // Check onboarding on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      const onboarded = window.localStorage.getItem("cxrner_drop_onboarded");
      if (!onboarded) {
        setIsTourModalOpen(true);
      }
    }
  }, []);

  // Animate CXP balance counter smoothly
  useEffect(() => {
    if (animatedBalance === balance) return;
    const diff = balance - animatedBalance;
    const step =
      Math.sign(diff) *
      Math.max(1, Math.min(Math.abs(diff), Math.ceil(Math.abs(diff) / 6)));
    const timer = setTimeout(() => {
      setAnimatedBalance((prev) => prev + step);
    }, 28);
    return () => clearTimeout(timer);
  }, [balance, animatedBalance]);

  // Sync SFX state and load Live Feed + Daily Scan + Progression on mount
  useEffect(() => {
    if (typeof window !== "undefined") {
      setSfxOn(isSfxEnabled());
      const params = new URLSearchParams(window.location.search);
      const giftParam = params.get("gift");
      if (giftParam) {
        setPromoCodeInput(giftParam);
        setActiveTab("earn");
      }
    }

    fetch("/api/cabinet/drop/actions")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.liveFeed)) setLiveFeed(d.liveFeed);
        else if (Array.isArray(d?.feed)) setLiveFeed(d.feed);
        if (Array.isArray(d?.leaderboard)) setLeaderboard(d.leaderboard);
        if (d?.dailyScan) setDailyScan(d.dailyScan);
        if (d?.progression) setProgression(d.progression);
      })
      .catch(() => {});
  }, []);

  // Derived unique & duplicate stats
  const ownedItemIds = useMemo(() => new Set(items.map((i) => i.item_id)), [items]);
  const uniqueCollectedCount = ownedItemIds.size;

  const duplicateSummary = useMemo(() => {
    const seen = new Set<string>();
    let dupCount = 0;
    let dupCxp = 0;
    const sorted = [...items].sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned));
    for (const item of sorted) {
      if (item.is_special_reward || item.rarity === "special_reward") {
        seen.add(item.item_id);
        continue;
      }
      if (!seen.has(item.item_id)) {
        seen.add(item.item_id);
        continue;
      }
      if (item.is_pinned) continue;
      dupCount += 1;
      dupCxp += SALVAGE_CXP_BY_RARITY[item.rarity] || 15;
    }
    return { count: dupCount, cxp: dupCxp };
  }, [items]);

  const pity: DropPityState = progression?.pity || DEFAULT_PITY;
  const rareLeft = Math.max(1, pity.rareThreshold - pity.rareCounter);
  const epicLeft = Math.max(1, pity.epicThreshold - pity.epicCounter);
  const hasDailyActionPending =
    Boolean(dailyScan?.canClaimToday) ||
    Boolean(progression && !progression.quests.dailyBeatClaimedToday);

  const handleClaimPromoCode = async (overrideCode?: string) => {
    const code = (overrideCode ?? promoCodeInput).trim();
    if (!code || isClaimingPromo) return;
    if (!isLoggedIn) {
      notify("Войдите в аккаунт CXRNER ID, чтобы активировать промокод");
      return;
    }
    setIsClaimingPromo(true);
    try {
      const res = await fetch("/api/cabinet/drop/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim_promo", code }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify(data.error || "Не удалось активировать код");
        return;
      }
      if (typeof data.newBalance === "number") setBalance(data.newBalance);
      setPromoCodeInput("");
      if (data.droppedItem) {
        const mapped: DropInventoryItem = {
          id: crypto.randomUUID(),
          user_id: username,
          item_id: data.droppedItem.id,
          item_name: data.droppedItem.name,
          specimen_code: data.droppedItem.specimen_code,
          rarity: data.droppedItem.rarity,
          serial_number: data.droppedItem.serial || 101,
          image_url: data.droppedItem.image_url,
          description: data.droppedItem.description,
          collection_name: data.droppedItem.collection_name || "SPECIMEN ARCHIVE",
          model_3d_type: "procedural",
          model_color: "#7DD3FC",
          obtained_via: "promo_gift",
          is_equipped: false,
          is_pinned: false,
          is_hidden: false,
          created_at: new Date().toISOString(),
        };
        setItems((prev) => [mapped, ...prev]);
        setInspectingItem(mapped);
      }
      notify(data.message || "Бонус успешно получен!", 4500);
    } catch {
      notify("Ошибка сети при проверке кода");
    } finally {
      setIsClaimingPromo(false);
    }
  };

  const handleCreateGiftLink = async (item: DropInventoryItem) => {
    if (!isLoggedIn) return;
    playClickSound();
    try {
      const res = await fetch("/api/cabinet/drop/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create_gift", inventoryItemId: item.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify(data.error || "Не удалось упаковать подарок");
        return;
      }
      const fullUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}${data.giftUrl}`
          : data.giftUrl;
      setGiftShareUrl(fullUrl);
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      navigator.clipboard?.writeText(fullUrl).catch(() => {});
      notify(`Подарочная ссылка для «${item.item_name}» скопирована!`, 4800);
    } catch {
      notify("Ошибка создания подарочной ссылки");
    }
  };

  const handleRunCaseBattle = async () => {
    if (isBattling) return;
    if (!isLoggedIn) {
      notify("Войдите в аккаунт CXRNER ID для участия в дуэли 1v1");
      return;
    }
    playClickSound();
    setIsBattling(true);
    setBattleResult(null);

    try {
      const [res] = await Promise.all([
        fetch("/api/cabinet/drop/actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "case_battle",
            caseId: selectedCase.id,
            opponentName: battleOpponent,
          }),
        }),
        new Promise((r) => setTimeout(r, 950)),
      ]);
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify(data.error || "Не удалось запустить дуэль");
        return;
      }
      if (typeof data.newBalance === "number") setBalance(data.newBalance);
      setBattleResult(data);
      if (data.won && data.userRoll && data.botRoll) {
        const toInv = (roll: any): DropInventoryItem => ({
          id: crypto.randomUUID(),
          user_id: username,
          item_id: roll.id,
          item_name: roll.name,
          specimen_code: roll.specimen_code,
          rarity: roll.rarity,
          serial_number: roll.serial || 101,
          image_url: roll.image_url,
          description: roll.description,
          collection_name: roll.collection_name || "SPECIMEN ARCHIVE",
          model_3d_type: "procedural",
          model_color: "#8B5CF6",
          obtained_via: "case_battle_1v1",
          is_equipped: false,
          is_pinned: false,
          is_hidden: false,
          created_at: new Date().toISOString(),
        });
        setItems((prev) => [toInv(data.botRoll), toInv(data.userRoll), ...prev]);
        notify(
          `Победа в дуэли! Забраны оба предмета: «${data.userRoll.name}» и «${data.botRoll.name}»`,
          5000
        );
      } else {
        notify(`Соперник выбил старший ранг. Начислен кэшбэк +${data.cashbackCxp || 20} CXP`, 4500);
      }
    } catch {
      notify("Сбой сети при проведении дуэли");
    } finally {
      setIsBattling(false);
    }
  };

  const handleSalvageItem = async (item: DropInventoryItem) => {
    if (!item?.id || item.id === "preview" || item.id.startsWith("seed_")) return;
    try {
      const res = await fetch("/api/cabinet/drop/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "salvage",
          inventoryItemId: item.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify(data.error || "Не удалось распылить предмет");
        return;
      }
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      setSelectedFusionIds((prev) => prev.filter((id) => id !== item.id));
      if (typeof data.newBalance === "number") setBalance(data.newBalance);
      if (inspectingItem?.id === item.id) setInspectingItem(null);
      notify(`«${item.item_name}» распылён! Начислено +${data.refundedCxp} CXP`);
    } catch {
      notify("Ошибка сети при распылении предмета");
    }
  };

  const handleSalvageDuplicates = async () => {
    if (duplicateSummary.count === 0 || isSalvagingDups) return;
    playClickSound();
    setIsSalvagingDups(true);
    try {
      const res = await fetch("/api/cabinet/drop/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "salvage_duplicates" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify(data.error || "Нет дубликатов для распыления");
        return;
      }
      if (Array.isArray(data.items)) setItems(data.items);
      if (typeof data.newBalance === "number") setBalance(data.newBalance);
      setSelectedFusionIds([]);
      notify(`Распылено ${data.salvagedCount} дубл. → начислено +${data.refundedCxp} CXP!`, 4200);
    } catch {
      notify("Ошибка при массовом распылении");
    } finally {
      setIsSalvagingDups(false);
    }
  };

  const handleClaimDailyScan = async () => {
    if (!isLoggedIn) {
      notify("Войдите в аккаунт CXRNER ID, чтобы забрать ежедневный CXP");
      return;
    }
    setIsClaimingDaily(true);
    try {
      const res = await fetch("/api/cabinet/drop/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "daily_scan" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify(data.error || "Скан уже выполнен сегодня");
        return;
      }
      if (typeof data.newBalance === "number") setBalance(data.newBalance);
      if (data.dailyScan) setDailyScan(data.dailyScan);
      if (data.bonusItem) {
        setItems((prev) => [data.bonusItem, ...prev]);
        setInspectingItem(data.bonusItem);
        notify(`7 дней серии! +${data.awardedCxp} CXP и бонусный «${data.bonusItem.item_name}»`, 4500);
      } else {
        notify(`Ежедневный скан (День ${data.streakDay}/7): +${data.awardedCxp} CXP!`);
      }
    } catch {
      notify("Ошибка при выполнении ежедневного скана");
    } finally {
      setIsClaimingDaily(false);
    }
  };

  const handleClaimMilestone = async (targetCount: number) => {
    if (!isLoggedIn || claimingMilestone !== null) return;
    playClickSound();
    setClaimingMilestone(targetCount);
    try {
      const res = await fetch("/api/cabinet/drop/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "claim_milestone", targetCount }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify(data.error || "Этап ещё не выполнен");
        return;
      }
      if (typeof data.newBalance === "number") setBalance(data.newBalance);
      setProgression((prev) =>
        prev
          ? {
              ...prev,
              collection: {
                ...prev.collection,
                claimedMilestones: data.claimedMilestones || prev.collection.claimedMilestones,
              },
            }
          : prev
      );
      notify(`Этап коллекции достигнут: +${data.awardedCxp} CXP!`);
    } catch {
      notify("Ошибка сети при получении награды");
    } finally {
      setClaimingMilestone(null);
    }
  };

  const eligibleFusionItems = items.filter(
    (i) => i.rarity === fusionRarity && !i.is_special_reward
  );

  const handleAutoSelectFusion = (targetRarity = fusionRarity) => {
    playClickSound();
    const candidates = items.filter(
      (i) => i.rarity === targetRarity && !i.is_special_reward
    );
    const sorted = [...candidates].sort((a, b) => Number(a.is_pinned) - Number(b.is_pinned));
    setSelectedFusionIds(sorted.slice(0, 5).map((i) => i.id));
  };

  const handleExecuteFusion = async () => {
    if (selectedFusionIds.length !== 5 || isFusing) return;
    playClickSound();
    setIsFusing(true);
    try {
      const res = await fetch("/api/cabinet/drop/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "fuse",
          itemIds: selectedFusionIds,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        notify(data.error || "Ошибка синтеза образцов");
        return;
      }
      const removeSet = new Set(selectedFusionIds);
      setItems((prev) => [data.fusedItem, ...prev.filter((i) => !removeSet.has(i.id))]);
      setSelectedFusionIds([]);
      if (typeof data.newBalance === "number") setBalance(data.newBalance);
      if (Array.isArray(data.liveFeed)) setLiveFeed(data.liveFeed);
      setInspectingItem(data.fusedItem);
      notify(
        `Синтез завершён! Получен «${data.fusedItem.item_name}» и +${data.bonusCxp} CXP`,
        4500
      );
    } catch {
      notify("Сбой сети при синтезе");
    } finally {
      setIsFusing(false);
    }
  };

  const pinnedCount = items.filter((i) => i.is_pinned).length;

  const handleCaseSuccess = (
    item: DropInventoryItem,
    balanceAfter: number,
    claimCode?: string,
    isSpecialReward?: boolean,
    meta?: {
      duplicate?: boolean;
      pityState?: DropPityState;
      triggeredPity?: "rare" | "epic" | null;
    }
  ) => {
    const normalizedItem: DropInventoryItem = {
      ...item,
      ...(claimCode ? { claim_code: claimCode } : {}),
      ...(isSpecialReward ? { is_special_reward: true } : {}),
    };
    setBalance(balanceAfter);
    setItems((prev) => [normalizedItem, ...prev]);

    if (meta?.pityState || claimCode) {
      setProgression((prev) => {
        const base: DropProgressionSummary = prev || {
          pity: DEFAULT_PITY,
          collection: {
            uniqueCount: uniqueCollectedCount,
            totalSpecimens: DROP_SPECIMENS.length,
            claimedMilestones: [],
          },
          quests: {
            completedIds: [],
            profileCompletion: 0,
            dailyBeatClaimedToday: false,
            dailySoundLabClaimedToday: false,
          },
          claims: [],
        };
        return {
          ...base,
          pity: meta?.pityState || base.pity,
          claims: claimCode
            ? [
                {
                  id: crypto.randomUUID(),
                  user_id: username,
                  reward_id: item.item_id,
                  reward_name: item.item_name,
                  claim_code: claimCode,
                  status: "WON",
                  won_at: new Date().toISOString(),
                },
                ...base.claims,
              ]
            : base.claims,
        };
      });
    }

    const newEntry: DropHistoryEntry = {
      id: crypto.randomUUID(),
      user_id: username,
      case_id: selectedCase.id,
      case_name: selectedCase.name,
      item_id: item.item_id,
      item_name: item.item_name,
      rarity: item.rarity,
      serial_number: item.serial_number,
      cxp_spent: selectedCase.price_cxp,
      created_at: new Date().toISOString(),
    };
    setHistory((prev) => [newEntry, ...prev]);
  };

  const handleTogglePin = async (item: DropInventoryItem) => {
    const newPinned = !item.is_pinned;
    if (newPinned && pinnedCount >= 6) {
      notify("Максимум 6 предметов на публичной витрине профиля");
      return;
    }
    try {
      const res = await fetch("/api/cabinet/drop/inventory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: item.id, isPinned: newPinned }),
      });
      const data = await res.json();
      if (data.ok) {
        setItems(data.items);
        notify(
          newPinned
            ? `«${item.item_name}» добавлен на витрину профиля!`
            : `«${item.item_name}» убран с витрины.`
        );
      }
    } catch {
      notify("Ошибка обновления статуса предмета");
    }
  };

  const handleInspectSpecimen = (specimen: (typeof DROP_SPECIMENS)[number]) => {
    playClickSound();
    const dummyItem: DropInventoryItem = {
      id: specimen.item_id,
      user_id: username,
      item_id: specimen.item_id,
      item_name: specimen.item_name,
      specimen_code: specimen.specimen_code,
      specimen_class: specimen.specimen_class,
      collection_name: specimen.collection_name,
      rarity: specimen.rarity,
      drop_chance: specimen.drop_chance,
      serial_number: 1,
      description: specimen.description,
      image_url: specimen.image_url,
      model_3d_type: "procedural",
      model_color: specimen.model_color,
      obtained_via: "specimen_archive",
      is_equipped: false,
      is_pinned: false,
      is_hidden: false,
      created_at: new Date().toISOString(),
    };
    setInspectingItem(dummyItem);
  };

  const filteredItems =
    inventoryRarityFilter === "all"
      ? items
      : items.filter((i) => i.rarity === inventoryRarityFilter);

  const fallbackRecentDrops = [
    { name: "CHROME SPIKE", rarity: "legendary", user: "kazumaiq", serial: "001601" },
    { name: "VOID CROWN", rarity: "legendary", user: "neimeks", serial: "001777" },
    { name: "WATCHER EYE", rarity: "epic", user: "cerrera_dark", serial: "001150" },
    { name: "CYBER VINYL GENESIS", rarity: "common", user: "phonk_lord", serial: "000184" },
    { name: "COVER VOUCHER", rarity: "special_reward", user: "starox", serial: "000000" },
    { name: "CHROME DISC", rarity: "rare", user: "mvrtx", serial: "000671" },
  ];

  const questIcons: Record<string, any> = {
    quest_profile_80: User,
    quest_telegram_link: Sparkles,
    quest_artist_verification: ShieldCheck,
    quest_submit_release: Disc3,
    quest_invite_artist: Users,
  };

  return (
    <div className="min-h-screen bg-transparent pt-20 sm:pt-24 pb-20 text-white selection:bg-[#8B5CF6] selection:text-white relative">
      {/* Status Toast */}
      {statusNotice && (
        <div className="fixed bottom-6 right-4 sm:right-6 z-50 max-w-sm px-4 py-3 rounded-2xl bg-[#0D1422]/95 border border-sky-300/45 backdrop-blur-2xl text-sky-100 text-xs font-sans shadow-[0_14px_40px_rgba(0,0,0,0.65)] animate-fade-in">
          {statusNotice}
        </div>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6 sm:space-y-8 relative z-10">
        {/* ===================================================================
            STUDIO ARENA TOP CONTROL BAR (Single Clean Bar Under Site Header)
            =================================================================== */}
        <div className="cxr-panel rounded-3xl p-3 sm:p-4 border border-white/12 bg-[#070510]/82 backdrop-blur-2xl flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Navigation Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 lg:pb-0">
            {[
              { id: "play" as const, label: "Кейсы", icon: Boxes },
              {
                id: "earn" as const,
                label: "Заработок CXP",
                icon: Coins,
                dot: hasDailyActionPending,
              },
              { id: "battle" as const, label: "Дуэль 1v1", icon: Swords },
              {
                id: "inventory" as const,
                label: "Склад и Синтез",
                icon: Layers,
                count: items.length,
              },
              { id: "collection" as const, label: "Коллекция и Топ", icon: Trophy },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    playClickSound();
                    setActiveTab(tab.id);
                  }}
                  className={`relative shrink-0 inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 rounded-2xl font-sans text-xs font-bold transition cursor-pointer ${
                    isActive
                      ? "bg-white text-[#05040A] shadow-[0_6px_20px_rgba(255,255,255,0.2)]"
                      : "bg-white/[0.04] hover:bg-white/[0.1] text-white/75 hover:text-white border border-white/10"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                  {typeof tab.count === "number" && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        isActive ? "bg-[#05040A]/15 text-[#05040A]" : "bg-white/10 text-white"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                  {tab.dot && !isActive && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34D399]" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Right HUD Controls */}
          <div className="flex items-center justify-between lg:justify-end gap-2 shrink-0 flex-wrap">
            {/* CXP Wallet Pill */}
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-sky-400/10 border border-sky-300/35">
              <Coins className="w-4 h-4 text-sky-300" />
              <span className="font-display font-black text-sm text-white tabular-nums">
                {animatedBalance}
              </span>
              <span className="font-mono text-[10px] font-bold text-sky-300">CXP</span>
              <button
                type="button"
                onClick={() => {
                  playClickSound();
                  setActiveTab("earn");
                }}
                className="ml-1 px-2.5 py-0.5 rounded-full bg-sky-300 hover:bg-white text-[#05040A] font-mono text-[10px] font-extrabold transition cursor-pointer"
              >
                + Заработать
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsRatesModalOpen(true)}
                title="Шансы выпадения"
                className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/12 border border-white/10 text-white/75 hover:text-white transition cursor-pointer"
              >
                <Percent className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsHistoryModalOpen(true)}
                title="История открытий"
                className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/12 border border-white/10 text-white/75 hover:text-white transition cursor-pointer"
              >
                <History className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsHelpModalOpen(true)}
                title="Как играть"
                className="p-2 rounded-xl bg-white/[0.05] hover:bg-white/12 border border-white/10 text-white/75 hover:text-white transition cursor-pointer"
              >
                <HelpCircle className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !sfxOn;
                  setSfxOn(next);
                  setSfxEnabled(next);
                }}
                title={sfxOn ? "Звук: ВКЛ" : "Звук: ВЫКЛ"}
                className={`p-2 rounded-xl border transition cursor-pointer ${
                  sfxOn
                    ? "bg-violet-500/18 border-violet-400/40 text-violet-200"
                    : "bg-white/[0.05] border-white/10 text-white/40"
                }`}
              >
                {sfxOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </button>
              {isLoggedIn ? (
                <Link
                  href={`/profile/${username}`}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/12 bg-white/[0.05] hover:bg-white/12 font-mono text-xs text-white transition"
                >
                  <User className="w-3.5 h-3.5 text-sky-300" />
                  <span>@{username}</span>
                </Link>
              ) : (
                <Link
                  href="/auth/login?redirect=/drop"
                  className="btn-energy px-4 py-1.5 rounded-xl font-sans text-xs font-bold text-white"
                >
                  Войти
                </Link>
              )}
            </div>
          </div>
        </div>

        {/* ===================================================================
            PURPOSE HERO + 4 REAL LABEL REWARDS + PITY & COLLECTION PROGRESS
            =================================================================== */}
        <section className="cxr-panel rounded-3xl p-5 sm:p-7 border border-white/12 bg-[#070510]/80 backdrop-blur-2xl space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="lg:col-span-7 space-y-2.5">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-400/10 border border-sky-300/25 font-mono text-[10px] uppercase tracking-[0.16em] text-sky-200 font-semibold">
                <Sparkles className="w-3.5 h-3.5 text-sky-300" />
                <span>CXRNER DROP · Игра без доната за активность на лейбле</span>
              </div>
              <h1 className="font-display font-black text-2xl sm:text-4xl tracking-tight text-white leading-tight">
                Собирай коллекцию и выбивай{" "}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-sky-200 via-white to-violet-300">
                  реальные бонусы для релизов
                </span>
              </h1>
              <p className="text-xs sm:text-sm text-white/70 font-sans max-w-2xl leading-relaxed">
                Зарабатывай CXP в студийных заданиях и мини-игре, открывай кейсы, выставляй редкие
                артефакты на витрину профиля CXRNER ID и охоться за ваучерами лейбла.
              </p>
            </div>

            {/* Player Progression Summary Cards */}
            <div className="lg:col-span-5 grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase text-white/55">
                  <span>Коллекция</span>
                  <span className="text-sky-300 font-bold">
                    {uniqueCollectedCount}/{DROP_SPECIMENS.length}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-sky-400 to-violet-400 transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round((uniqueCollectedCount / DROP_SPECIMENS.length) * 100)
                      )}%`,
                    }}
                  />
                </div>
                <div className="text-[11px] text-white/70 font-sans">
                  Бонусы за 3, 6, 10 и 15 образцов
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase text-white/55">
                  <span>Гарант Epic+</span>
                  <span className="text-amber-300 font-bold">через {epicLeft}</span>
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-violet-400 to-amber-300 transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round((pity.epicCounter / pity.epicThreshold) * 100)
                      )}%`,
                    }}
                  />
                </div>
                <div className="text-[11px] text-white/70 font-sans">
                  Rare+ каждые {rareLeft} откр. · Epic+ на 10-м
                </div>
              </div>
            </div>
          </div>

          {/* 4 Real Label Perks Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
            {LABEL_PERKS_SHOWCASE.map((perk) => {
              const spec = DROP_SPECIMENS.find((s) => s.item_id === perk.item_id);
              const isWon = progression?.claims?.some((c) => c.reward_id === perk.item_id);
              return (
                <button
                  key={perk.item_id}
                  type="button"
                  onClick={() => spec && handleInspectSpecimen(spec)}
                  className="p-3 rounded-2xl bg-white/[0.03] hover:bg-white/[0.08] border border-white/10 hover:border-white/25 text-left transition flex items-start gap-3 group cursor-pointer"
                >
                  <div
                    className="w-8 h-8 rounded-xl shrink-0 flex items-center justify-center border mt-0.5"
                    style={{
                      backgroundColor: `${perk.accent}1A`,
                      borderColor: `${perk.accent}4D`,
                      color: perk.accent,
                    }}
                  >
                    <Award className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display font-bold text-xs text-white truncate">
                        {perk.shortTitle}
                      </span>
                      {isWon && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-mono font-bold">
                          ЕСТЬ
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-white/60 truncate mt-0.5">
                      {perk.perkValue}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* ===================================================================
            TAB 1: PLAY ARENA (CASES)
            =================================================================== */}
        {activeTab === "play" && (
          <div className="space-y-7">
            {/* Compact Daily Check-In Quick Strip */}
            <div className="cxr-panel rounded-2xl px-4 py-3.5 border border-sky-300/20 bg-gradient-to-r from-sky-400/[0.08] via-[#080614]/85 to-violet-500/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-sky-400/15 border border-sky-300/30 flex items-center justify-center text-sky-300 shrink-0">
                  <Gift className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-display font-bold text-sm text-white">
                    {dailyScan && !dailyScan.canClaimToday
                      ? `Ежедневный бонус получен · Серия ${dailyScan.currentStreak}/7 дней`
                      : `Забери бесплатные +${
                          dailyScan?.rewardsSchedule?.find(
                            (r) => r.day === (dailyScan?.nextStreakDay || 1)
                          )?.cxp || 15
                        } CXP за сегодняшний визит`}
                  </div>
                  <div className="text-xs text-white/60">
                    На 7-й день серии — +75 CXP и гарантированный редкий артефакт бесплатно.
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {dailyScan?.canClaimToday !== false ? (
                  <button
                    type="button"
                    disabled={isClaimingDaily}
                    onClick={handleClaimDailyScan}
                    className="btn-energy px-5 py-2.5 rounded-full font-sans text-xs font-bold text-white cursor-pointer"
                  >
                    {isClaimingDaily ? "Получаем..." : "Забрать сейчас"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab("earn")}
                    className="px-4 py-2 rounded-full border border-white/15 bg-white/[0.06] hover:bg-white/12 font-sans text-xs font-semibold text-sky-200 transition cursor-pointer"
                  >
                    Ещё способы CXP →
                  </button>
                )}
              </div>
            </div>

            {/* Case Selector Cards (With Preview Badges) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
              {DROP_CASES.map((c) => {
                const isSelected = c.id === selectedCase.id;
                const canAffordCase = balance >= c.price_cxp;
                const cAccent =
                  c.id === "case_002_black_specimen"
                    ? "#A855F7"
                    : c.id === "case_003_chrome_age"
                    ? "#38BDF8"
                    : "#8B5CF6";
                const topPreview = DROP_SPECIMENS.filter(
                  (s) =>
                    c.available_rarities.includes(s.rarity) &&
                    (!s.case_id || s.case_id === c.id) &&
                    s.rarity !== "common"
                ).slice(0, 3);

                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      playClickSound();
                      setSelectedCaseId(c.id);
                    }}
                    className={`p-5 rounded-3xl text-left border transition-all duration-300 relative overflow-hidden group cursor-pointer ${
                      isSelected
                        ? "border-white/35 bg-[#0C0918]/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_18px_45px_rgba(0,0,0,0.65)] -translate-y-0.5"
                        : "border-white/10 bg-[#070510]/75 hover:border-white/25 hover:bg-[#0B0816]/85"
                    }`}
                  >
                    <div
                      className="pointer-events-none absolute inset-x-0 top-0 h-[2px] transition-opacity duration-300"
                      style={{
                        background: `linear-gradient(90deg, transparent, ${cAccent}, transparent)`,
                        opacity: isSelected ? 1 : 0.35,
                      }}
                    />

                    <div className="flex items-center justify-between gap-2 mb-2.5">
                      <span
                        className="font-mono text-[10px] uppercase tracking-wider font-bold"
                        style={{ color: cAccent }}
                      >
                        {c.subtitle}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full font-mono text-[10px] font-bold border ${
                          canAffordCase
                            ? "bg-sky-400/15 border-sky-300/35 text-sky-200"
                            : "bg-white/[0.06] border-white/15 text-white/75"
                        }`}
                      >
                        {c.price_cxp} CXP
                      </span>
                    </div>

                    <h2 className="font-display font-black text-lg uppercase tracking-tight text-white mb-1">
                      {c.name}
                    </h2>
                    <p className="text-xs text-white/65 leading-relaxed mb-4 line-clamp-2 font-sans">
                      {c.description}
                    </p>

                    <div className="flex items-center justify-between gap-3">
                      <div className="relative w-20 h-24 shrink-0 rounded-xl overflow-hidden flex items-center justify-center">
                        <img
                          src={c.cover_url}
                          alt={c.name}
                          className="w-full h-full object-contain drop-shadow-[0_10px_20px_rgba(0,0,0,0.75)] group-hover:scale-105 transition-transform"
                        />
                      </div>

                      <div className="flex-1 space-y-2">
                        <div className="text-[10px] font-mono uppercase text-white/45">
                          Ключевые шансы:
                        </div>
                        <div className="flex flex-wrap gap-1 font-mono text-[9px]">
                          <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-200">
                            Epic {c.drop_rates.epic}%
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200">
                            Leg {c.drop_rates.legendary}%
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-yellow-500/15 text-yellow-200">
                            Ваучер {c.drop_rates.special_reward}%
                          </span>
                        </div>
                        <div className="flex items-center -space-x-1.5 pt-0.5">
                          {topPreview.map((tp) => (
                            <img
                              key={tp.item_id}
                              src={tp.image_url}
                              alt={tp.item_name}
                              className="w-7 h-7 rounded-lg object-cover border border-white/25 bg-black/70"
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Central Opening Stage */}
            <div className="cxr-panel-chrome rounded-3xl p-5 sm:p-8 border border-white/15 bg-[#080612]/88 backdrop-blur-2xl">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-center">
                {/* 3D Pouch */}
                <div className="lg:col-span-5 flex flex-col items-center">
                  <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#05040A]/90 p-2">
                    <ZipPacket3DViewer
                      caseId={selectedCase.id}
                      themeColor={
                        selectedCase.id === "case_002_black_specimen"
                          ? "#A855F7"
                          : selectedCase.id === "case_003_chrome_age"
                          ? "#38BDF8"
                          : "#8B5CF6"
                      }
                      labelCode={selectedCase.subtitle}
                      specimenName={selectedCase.name}
                      heightClass="h-[260px] sm:h-[320px]"
                    />
                  </div>
                </div>

                {/* Action Terminal */}
                <div className="lg:col-span-7 space-y-5">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/15 font-mono text-[10px] uppercase tracking-wider text-sky-200">
                        Выбранный кейс
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/12 border border-amber-400/30 font-mono text-[10px] text-amber-200">
                        До гаранта Epic+: {epicLeft} откр.
                      </span>
                    </div>
                    <h2 className="font-display font-black text-2xl sm:text-3xl text-white">
                      {selectedCase.name}
                    </h2>
                    <p className="text-xs sm:text-sm text-white/70 font-sans leading-relaxed">
                      {selectedCase.description}
                    </p>
                  </div>

                  {/* Clear Stats */}
                  <div className="grid grid-cols-3 gap-3 p-4 rounded-2xl bg-white/[0.03] border border-white/10">
                    <div>
                      <span className="text-[10px] font-mono uppercase text-white/45 block">
                        Цена
                      </span>
                      <span className="font-display font-black text-lg text-white">
                        {selectedCase.price_cxp} CXP
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-mono uppercase text-white/45 block">
                        Ваш баланс
                      </span>
                      <span
                        className={`font-display font-black text-lg ${
                          balance >= selectedCase.price_cxp ? "text-sky-300" : "text-rose-400"
                        }`}
                      >
                        {animatedBalance} CXP
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-mono uppercase text-white/45 block">
                        Кешбэк дубля
                      </span>
                      <span className="font-display font-black text-lg text-violet-300">
                        15–250 CXP
                      </span>
                    </div>
                  </div>

                  {/* Primary Buttons */}
                  <div className="space-y-2.5">
                    {balance >= selectedCase.price_cxp ? (
                      <button
                        type="button"
                        onClick={() => {
                          playClickSound();
                          if (!isLoggedIn) {
                            notify("Войдите в аккаунт CXRNER ID, чтобы открыть кейс и сохранить предметы");
                            return;
                          }
                          setIsOpeningModalOpen(true);
                        }}
                        className="w-full btn-energy py-4 rounded-full font-display text-sm uppercase font-black tracking-wider text-white flex items-center justify-center gap-2.5 cursor-pointer"
                      >
                        <Boxes className="w-5 h-5 text-sky-200" />
                        <span>Открыть с рулеткой ({selectedCase.price_cxp} CXP)</span>
                      </button>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            playClickSound();
                            setActiveTab("earn");
                          }}
                          className="btn-energy py-3.5 px-5 rounded-full font-display text-xs sm:text-sm uppercase font-black tracking-wider text-white flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Coins className="w-4 h-4 text-sky-200" />
                          <span>Заработать ещё {selectedCase.price_cxp - balance} CXP</span>
                        </button>
                        {duplicateSummary.count > 0 && (
                          <button
                            type="button"
                            onClick={handleSalvageDuplicates}
                            className="py-3.5 px-5 rounded-full border border-sky-300/40 bg-sky-400/12 hover:bg-sky-400/20 font-sans text-xs font-bold text-sky-200 flex items-center justify-center gap-2 cursor-pointer transition"
                          >
                            <Sparkles className="w-4 h-4" />
                            <span>Распылить дубликаты (+{duplicateSummary.cxp} CXP)</span>
                          </button>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsRatesModalOpen(true)}
                        className="px-4 py-2 rounded-full border border-white/12 bg-white/[0.04] hover:bg-white/10 font-mono text-[11px] text-white/80 inline-flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Percent className="w-3.5 h-3.5 text-sky-300" />
                        <span>Точные шансы</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("battle")}
                        className="px-4 py-2 rounded-full border border-white/12 bg-white/[0.04] hover:bg-white/10 font-mono text-[11px] text-white/80 inline-flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Swords className="w-3.5 h-3.5 text-violet-300" />
                        <span>Сыграть в 1v1</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("collection")}
                        className="px-4 py-2 rounded-full border border-white/12 bg-white/[0.04] hover:bg-white/10 font-mono text-[11px] text-white/80 inline-flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-amber-300" />
                        <span>Все призы ({DROP_SPECIMENS.length})</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Live Feed Strip */}
            <div className="cxr-panel rounded-2xl p-3 border border-white/10 bg-[#06040C]/75 flex items-center gap-3 overflow-hidden">
              <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-400/12 text-sky-300 font-mono text-[10px] font-bold uppercase">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-pulse" />
                Лента находок
              </span>
              <div className="flex items-center gap-3 overflow-x-auto no-scrollbar whitespace-nowrap">
                {(liveFeed.length > 0
                  ? liveFeed
                  : fallbackRecentDrops.map((d, i) => ({
                      id: `seed_fallback_${i}`,
                      username: d.user,
                      display_name: d.user,
                      is_verified: i % 2 === 0,
                      item_id:
                        DROP_SPECIMENS.find((s) =>
                          s.item_name.toLowerCase().includes(d.name.toLowerCase())
                        )?.item_id || DROP_SPECIMENS[0].item_id,
                      item_name: d.name,
                      specimen_code: "ARCHIVE",
                      collection_name: "ARCHIVE",
                      rarity: d.rarity as ItemRarity,
                      serial_number: Number(d.serial) || 101,
                      image_url:
                        DROP_SPECIMENS.find((s) =>
                          s.item_name.toLowerCase().includes(d.name.toLowerCase())
                        )?.image_url || DROP_SPECIMENS[0].image_url,
                      description: "",
                      case_name: "CASE 001 — ARCHIVE",
                    }))
                ).map((drop, idx) => {
                  const theme = RARITY_THEMES[drop.rarity as ItemRarity] || RARITY_THEMES.common;
                  return (
                    <button
                      type="button"
                      key={drop.id || idx}
                      onClick={() => {
                        const match =
                          DROP_SPECIMENS.find((s) => s.item_id === drop.item_id) ||
                          DROP_SPECIMENS.find((s) =>
                            s.item_name.toLowerCase().includes(drop.item_name.toLowerCase())
                          );
                        if (match) handleInspectSpecimen(match);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/10 font-mono text-[10px] transition cursor-pointer"
                    >
                      <span className="text-white/55">@{drop.username}</span>
                      <span className="text-white font-semibold">{drop.item_name}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded text-[8px] font-bold uppercase border ${theme.pillBg}`}
                      >
                        {drop.rarity === "special_reward" ? "SPECIAL" : drop.rarity}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 2: EARN CXP HUB
            =================================================================== */}
        {activeTab === "earn" && (
          <div className="space-y-6 animate-fade-in">
            {/* 1. Daily 7-Day Check-In */}
            <div className="cxr-panel rounded-3xl border border-sky-300/25 bg-[#070510]/85 p-5 sm:p-7 space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-sky-300 font-bold">
                    <Gift className="w-3.5 h-3.5" />
                    <span>Ежедневный скан · Серия 7 дней</span>
                  </div>
                  <h2 className="font-display font-black text-xl text-white">
                    Получай до +75 CXP каждый день + редкий дроп на 7-й день
                  </h2>
                </div>

                <button
                  type="button"
                  disabled={isClaimingDaily || (dailyScan !== null && !dailyScan.canClaimToday)}
                  onClick={handleClaimDailyScan}
                  className={`shrink-0 px-6 py-3 rounded-full font-sans text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                    dailyScan && !dailyScan.canClaimToday
                      ? "bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 cursor-default"
                      : "btn-energy text-white"
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                  <span>
                    {isClaimingDaily
                      ? "Начисляем..."
                      : dailyScan && !dailyScan.canClaimToday
                      ? `Получено сегодня (Серия ${dailyScan.currentStreak}/7)`
                      : `Забрать +${
                          dailyScan?.rewardsSchedule?.find(
                            (r) => r.day === (dailyScan?.nextStreakDay || 1)
                          )?.cxp || 15
                        } CXP`}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-7 gap-1.5 sm:gap-2.5">
                {[
                  { day: 1, cxp: 15 },
                  { day: 2, cxp: 20 },
                  { day: 3, cxp: 25 },
                  { day: 4, cxp: 30 },
                  { day: 5, cxp: 40 },
                  { day: 6, cxp: 50 },
                  { day: 7, cxp: 75, bonus: true },
                ].map((d) => {
                  const streak = dailyScan?.currentStreak || 0;
                  const nextDay = dailyScan?.nextStreakDay || 1;
                  const isDone = d.day <= streak && !(dailyScan?.canClaimToday && d.day === nextDay);
                  const isCurrent = Boolean(dailyScan?.canClaimToday ?? true) && d.day === nextDay;
                  return (
                    <div
                      key={d.day}
                      className={`p-2 sm:p-3 rounded-2xl border text-center transition ${
                        isDone
                          ? "border-emerald-400/45 bg-emerald-500/15 text-emerald-200"
                          : isCurrent
                          ? "border-sky-300 bg-sky-400/15 text-white shadow-[0_0_20px_rgba(125,211,252,0.2)]"
                          : "border-white/10 bg-black/35 text-white/50"
                      }`}
                    >
                      <div className="font-mono text-[9px] uppercase font-bold">День {d.day}</div>
                      <div className="font-display font-black text-xs sm:text-base mt-0.5">
                        +{d.cxp}
                      </div>
                      <div className="font-mono text-[8px] opacity-85">
                        {d.bonus ? "+Артефакт" : isDone ? "Взято" : "CXP"}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 2. Studio Beat Calibration Mini-Game */}
            <BeatCalibrationGame
              isLoggedIn={isLoggedIn}
              alreadyClaimedToday={Boolean(progression?.quests.dailyBeatClaimedToday)}
              onClaimSuccess={(awarded, newBal) => {
                setBalance(newBal);
                setProgression((prev) =>
                  prev
                    ? { ...prev, quests: { ...prev.quests, dailyBeatClaimedToday: true } }
                    : prev
                );
                notify(`Студийный бит-скан завершён: +${awarded} CXP!`);
              }}
              onRequireLogin={() => notify("Войдите в аккаунт CXRNER ID, чтобы зарабатывать CXP")}
            />

            {/* 3. Collection Milestones + Promo Codes */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Collection Milestones */}
              <div className="lg:col-span-7 cxr-panel rounded-3xl p-5 sm:p-6 border border-white/12 bg-[#070510]/85 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-black text-lg text-white">
                      Бонусы за сбор коллекции ({uniqueCollectedCount}/{DROP_SPECIMENS.length})
                    </h3>
                    <p className="text-xs text-white/60">
                      Собирай уникальные образцы и забирай крупные награды CXP.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {COLLECTION_MILESTONES.map((m) => {
                    const claimed = progression?.collection.claimedMilestones.includes(m.count);
                    const reached = uniqueCollectedCount >= m.count;
                    return (
                      <div
                        key={m.count}
                        className={`p-4 rounded-2xl border transition flex flex-col justify-between gap-3 ${
                          claimed
                            ? "border-emerald-400/35 bg-emerald-500/10"
                            : reached
                            ? "border-sky-300/45 bg-sky-400/10"
                            : "border-white/10 bg-white/[0.02]"
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-display font-bold text-sm text-white">
                              {m.title}
                            </span>
                            <span className="px-2 py-0.5 rounded-lg bg-sky-400/15 text-sky-200 font-mono text-[11px] font-bold">
                              +{m.rewardCxp} CXP
                            </span>
                          </div>
                          <p className="text-xs text-white/60 mt-1">{m.subtitle}</p>
                        </div>

                        {claimed ? (
                          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-300 font-bold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Награда получена
                          </div>
                        ) : reached ? (
                          <button
                            type="button"
                            disabled={claimingMilestone === m.count}
                            onClick={() => handleClaimMilestone(m.count)}
                            className="w-full py-2 rounded-xl bg-sky-300 hover:bg-white text-[#05040A] font-sans text-xs font-bold transition cursor-pointer"
                          >
                            {claimingMilestone === m.count
                              ? "Начисляем..."
                              : `Забрать +${m.rewardCxp} CXP`}
                          </button>
                        ) : (
                          <div className="font-mono text-[11px] text-white/50">
                            Прогресс: {Math.min(uniqueCollectedCount, m.count)} / {m.count}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Promo & Gift Codes */}
              <div className="lg:col-span-5 cxr-panel rounded-3xl p-5 sm:p-6 border border-white/12 bg-[#070510]/85 space-y-4 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-violet-300 font-bold">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Промокоды и подарки</span>
                  </div>
                  <h3 className="font-display font-black text-lg text-white">
                    Активируй код на быстрый старт
                  </h3>
                  <p className="text-xs text-white/65">
                    Введи промокод или подарочную ссылку от друга, чтобы сразу получить CXP на кейсы.
                  </p>

                  <div className="flex items-center gap-2 bg-black/50 border border-white/15 rounded-2xl p-1.5">
                    <input
                      type="text"
                      value={promoCodeInput}
                      onChange={(e) => setPromoCodeInput(e.target.value)}
                      placeholder="Например: WINTER27"
                      className="bg-transparent px-3 py-2 text-xs font-mono text-white placeholder-white/35 focus:outline-none flex-1 min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() => handleClaimPromoCode()}
                      disabled={isClaimingPromo}
                      className="px-4 py-2 rounded-xl bg-white hover:bg-sky-200 text-[#05040A] font-sans text-xs font-bold transition cursor-pointer shrink-0"
                    >
                      {isClaimingPromo ? "..." : "Применить"}
                    </button>
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-white/10">
                  <span className="font-mono text-[10px] uppercase text-white/45 block">
                    Доступные коды (нажмите, чтобы подставить):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { code: "WINTER27", label: "WINTER27 · +100 CXP" },
                      { code: "CXRNER2026", label: "CXRNER2026 · +100 CXP + дроп" },
                      { code: "ARCHIVE75", label: "ARCHIVE75 · +75 CXP" },
                      { code: "DROP50", label: "DROP50 · +50 CXP" },
                    ].map((p) => (
                      <button
                        key={p.code}
                        type="button"
                        onClick={() => setPromoCodeInput(p.code)}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-sky-400/15 border border-white/12 hover:border-sky-300/35 font-mono text-[10px] text-sky-200 transition cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* 4. Ecosystem Quests Checklist */}
            <div className="cxr-panel rounded-3xl p-5 sm:p-7 border border-white/12 bg-[#070510]/85 space-y-4">
              <div>
                <h3 className="font-display font-black text-lg text-white">
                  Задания экосистемы CXRNER MUSIC
                </h3>
                <p className="text-xs text-white/60">
                  Награды начисляются автоматически при выполнении шагов в личном кабинете артиста.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {CXP_QUESTS_CATALOG.map((quest) => {
                  const Icon = questIcons[quest.id] || Sparkles;
                  const isDone = progression?.quests.completedIds.includes(quest.id);
                  return (
                    <div
                      key={quest.id}
                      className={`p-4 rounded-2xl border flex items-center justify-between gap-4 ${
                        isDone
                          ? "border-emerald-400/30 bg-emerald-500/8"
                          : "border-white/10 bg-white/[0.03]"
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                            isDone
                              ? "bg-emerald-500/20 border-emerald-400/40 text-emerald-300"
                              : "bg-sky-400/12 border-sky-300/25 text-sky-300"
                          }`}
                        >
                          {isDone ? (
                            <CheckCircle2 className="w-4 h-4" />
                          ) : (
                            <Icon className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="font-display font-bold text-sm text-white truncate">
                              {quest.title}
                            </h4>
                            <span className="shrink-0 font-mono text-[10px] font-bold text-sky-300">
                              +{quest.reward_cxp} CXP
                            </span>
                          </div>
                          <p className="text-xs text-white/60 mt-0.5 line-clamp-2">
                            {quest.description}
                          </p>
                        </div>
                      </div>

                      {isDone ? (
                        <span className="shrink-0 px-3 py-1.5 rounded-full bg-emerald-500/15 text-emerald-300 font-mono text-[10px] font-bold">
                          Выполнено
                        </span>
                      ) : (
                        <Link
                          href={quest.action_href}
                          className="shrink-0 inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white font-sans text-xs font-semibold transition"
                        >
                          <span>{quest.action_label}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 3: 1v1 CASE BATTLE
            =================================================================== */}
        {activeTab === "battle" && (
          <div className="cxr-panel rounded-3xl p-5 sm:p-8 border border-white/12 bg-[#070510]/85 space-y-6 animate-fade-in">
            <div className="space-y-1.5 border-b border-white/10 pb-5">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-500/15 border border-rose-400/35 font-mono text-[10px] uppercase tracking-wider text-rose-200 font-bold">
                <Swords className="w-3.5 h-3.5" />
                <span>Дуэль капсул 1 на 1</span>
              </div>
              <h2 className="font-display font-black text-2xl sm:text-3xl text-white">
                Выиграй сразу 2 артефакта за цену одного кейса
              </h2>
              <p className="text-xs sm:text-sm text-white/70 max-w-2xl">
                Ты и соперник одновременно открываете выбранный кейс. Победитель забирает{" "}
                <strong className="text-sky-300">оба предмета</strong> к себе на склад. Если удача
                на стороне соперника — получаешь кэшбэк{" "}
                <strong className="text-violet-300">+20 CXP</strong>.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
                <span className="font-mono text-[10px] uppercase tracking-wider text-white/55 block">
                  1. Выбери кейс для ставки
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {DROP_CASES.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedCaseId(c.id)}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        selectedCaseId === c.id
                          ? "border-sky-300 bg-sky-400/15 text-white"
                          : "border-white/10 bg-black/35 text-white/65 hover:text-white"
                      }`}
                    >
                      <div className="font-display font-bold text-xs truncate">
                        {c.name.replace("CASE ", "")}
                      </div>
                      <div className="font-mono text-[10px] text-sky-300 font-bold mt-1">
                        {c.price_cxp} CXP
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
                <span className="font-mono text-[10px] uppercase tracking-wider text-white/55 block">
                  2. Выбери соперника
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    "CYBER-BOT // ARCHIVE-09",
                    "KAZUMA // PHANTOM",
                    "VOID HUNTER // X7",
                  ].map((opp) => (
                    <button
                      key={opp}
                      type="button"
                      onClick={() => setBattleOpponent(opp)}
                      className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                        battleOpponent === opp
                          ? "border-violet-400 bg-violet-500/20 text-white"
                          : "border-white/10 bg-black/35 text-white/65 hover:text-white"
                      }`}
                    >
                      <div className="font-mono text-[10px] font-bold uppercase truncate">
                        {opp.split(" // ")[0]}
                      </div>
                      <div className="font-mono text-[9px] text-white/45 mt-1 truncate">
                        {opp.split(" // ")[1]}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-11 gap-4 items-center">
              <div className="md:col-span-5 p-5 rounded-2xl border border-sky-300/30 bg-black/45 text-center space-y-3">
                <span className="font-mono text-[10px] uppercase tracking-wider text-sky-300 font-bold">
                  Вы · @{username}
                </span>
                {isBattling ? (
                  <div className="py-10 font-mono text-xs text-sky-200 animate-pulse">
                    Открываем ваш кейс...
                  </div>
                ) : battleResult?.userRoll ? (
                  <div className="space-y-2">
                    <img
                      src={battleResult.userRoll.image_url || "/drop/items/common-chip.svg"}
                      alt={battleResult.userRoll.name}
                      className="w-28 h-28 mx-auto object-contain"
                    />
                    <div className="font-display font-black text-base text-white uppercase">
                      {battleResult.userRoll.name}
                    </div>
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-sky-400/15 border border-sky-300/35 font-mono text-[10px] uppercase text-sky-200 font-bold">
                      {String(battleResult.userRoll.rarity).toUpperCase()} · №
                      {battleResult.userRoll.serial}
                    </span>
                  </div>
                ) : (
                  <div className="py-10 font-mono text-xs text-white/45">Готов к дуэли</div>
                )}
              </div>

              <div className="md:col-span-1 flex items-center justify-center">
                <div
                  className={`w-12 h-12 rounded-full bg-gradient-to-br from-violet-500 to-rose-500 flex items-center justify-center font-display font-black text-sm text-white shadow-[0_0_24px_rgba(244,63,94,0.4)] ${
                    isBattling ? "animate-spin" : ""
                  }`}
                >
                  VS
                </div>
              </div>

              <div className="md:col-span-5 p-5 rounded-2xl border border-rose-400/30 bg-black/45 text-center space-y-3">
                <span className="font-mono text-[10px] uppercase tracking-wider text-rose-300 font-bold">
                  Соперник · {battleOpponent}
                </span>
                {isBattling ? (
                  <div className="py-10 font-mono text-xs text-rose-200 animate-pulse">
                    Соперник открывает кейс...
                  </div>
                ) : battleResult?.botRoll ? (
                  <div className="space-y-2">
                    <img
                      src={battleResult.botRoll.image_url || "/drop/items/common-chip.svg"}
                      alt={battleResult.botRoll.name}
                      className="w-28 h-28 mx-auto object-contain"
                    />
                    <div className="font-display font-black text-base text-white uppercase">
                      {battleResult.botRoll.name}
                    </div>
                    <span className="inline-block px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/35 font-mono text-[10px] uppercase text-rose-200 font-bold">
                      {String(battleResult.botRoll.rarity).toUpperCase()} · №
                      {battleResult.botRoll.serial}
                    </span>
                  </div>
                ) : (
                  <div className="py-10 font-mono text-xs text-white/45">Ожидает вызова</div>
                )}
              </div>
            </div>

            {battleResult && !isBattling && (
              <div
                className={`p-4 rounded-2xl border text-center font-sans text-xs sm:text-sm font-semibold ${
                  battleResult.won
                    ? "border-emerald-400/45 bg-emerald-500/15 text-emerald-200"
                    : "border-violet-400/40 bg-violet-500/15 text-violet-100"
                }`}
              >
                {battleResult.won
                  ? "Победа! Оба выпавших артефакта добавлены в ваш склад."
                  : `В этот раз победил соперник — возвращён кэшбэк +${
                      battleResult.cashbackCxp || 20
                    } CXP.`}
              </div>
            )}

            <div className="flex justify-center">
              <button
                type="button"
                onClick={handleRunCaseBattle}
                disabled={isBattling}
                className="btn-energy px-10 py-4 rounded-full font-display font-black text-sm uppercase tracking-wider text-white cursor-pointer disabled:opacity-50"
              >
                {isBattling
                  ? "Идёт дуэль..."
                  : `Начать дуэль 1v1 за ${selectedCase.price_cxp} CXP`}
              </button>
            </div>
          </div>
        )}

        {/* ===================================================================
            TAB 4: INVENTORY & FUSION 5->1
            =================================================================== */}
        {activeTab === "inventory" && (
          <div className="space-y-6 animate-fade-in">
            {/* Sub-mode switcher + Bulk Salvage */}
            <div className="cxr-panel rounded-3xl p-4 sm:p-5 border border-white/12 bg-[#070510]/85 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="inline-flex p-1 rounded-2xl bg-white/[0.04] border border-white/10 self-start">
                <button
                  type="button"
                  onClick={() => {
                    playClickSound();
                    setInventorySubTab("items");
                  }}
                  className={`px-4 py-2 rounded-xl font-sans text-xs font-bold transition cursor-pointer ${
                    inventorySubTab === "items"
                      ? "bg-white text-[#05040A]"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  Мои предметы ({items.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    playClickSound();
                    setInventorySubTab("fusion");
                  }}
                  className={`px-4 py-2 rounded-xl font-sans text-xs font-bold transition cursor-pointer ${
                    inventorySubTab === "fusion"
                      ? "bg-white text-[#05040A]"
                      : "text-white/70 hover:text-white"
                  }`}
                >
                  Синтез 5 → 1 (+15 CXP)
                </button>
              </div>

              {inventorySubTab === "items" && (
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono text-[11px] text-white/60">
                    На витрине профиля: <strong className="text-white">{pinnedCount}/6</strong>
                  </span>
                  {duplicateSummary.count > 0 && (
                    <button
                      type="button"
                      disabled={isSalvagingDups}
                      onClick={handleSalvageDuplicates}
                      className="px-4 py-2 rounded-full border border-sky-300/40 bg-sky-400/12 hover:bg-sky-400/22 font-sans text-xs font-bold text-sky-200 inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {isSalvagingDups
                          ? "Распыляем..."
                          : `Распылить ${duplicateSummary.count} дубл. (+${duplicateSummary.cxp} CXP)`}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {inventorySubTab === "items" ? (
              <div className="space-y-5">
                {/* Filter Pills */}
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { key: "all", label: "Все" },
                    { key: "common", label: "Common" },
                    { key: "rare", label: "Rare" },
                    { key: "epic", label: "Epic" },
                    { key: "legendary", label: "Legendary" },
                    { key: "mythic", label: "Mythic" },
                    { key: "special_reward", label: "Ваучеры" },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setInventoryRarityFilter(f.key)}
                      className={`px-3 py-1.5 rounded-full font-mono text-xs transition cursor-pointer ${
                        inventoryRarityFilter === f.key
                          ? "bg-violet-500 text-white font-bold"
                          : "bg-white/[0.05] text-white/70 hover:text-white border border-white/10"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {filteredItems.length === 0 ? (
                  <div className="cxr-panel p-14 text-center rounded-3xl border border-white/10 bg-[#070510]/75 space-y-4">
                    <Boxes className="w-12 h-12 text-violet-400/60 mx-auto" />
                    <div className="space-y-1">
                      <h3 className="font-display font-black text-lg text-white">
                        На складе пока нет предметов
                      </h3>
                      <p className="text-xs text-white/60 max-w-sm mx-auto">
                        Откройте первый кейс во вкладке «Кейсы» или заберите стартовый CXP во
                        вкладке «Заработок CXP».
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab("play")}
                      className="btn-energy px-6 py-2.5 rounded-full font-sans text-xs font-bold text-white cursor-pointer"
                    >
                      Перейти к кейсам
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                    {filteredItems.map((item) => (
                      <div
                        key={item.id}
                        className="cxr-panel p-3 rounded-2xl bg-[#070510]/80 border border-white/10 hover:border-white/25 transition space-y-3"
                      >
                        <SpecimenVisual
                          itemId={item.item_id}
                          itemName={item.item_name}
                          rarity={item.rarity}
                          imageUrl={item.image_url}
                          serialNumber={item.serial_number}
                          collectionName={item.collection_name}
                          isSpecialReward={item.rarity === "special_reward"}
                          interactiveTilt={false}
                        />

                        <div className="space-y-0.5 text-center">
                          <h4 className="font-display font-bold text-xs uppercase text-white truncate">
                            {item.item_name}
                          </h4>
                          <p className="font-mono text-[9px] text-white/55">
                            №{String(item.serial_number).padStart(6, "0")}
                          </p>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setInspectingItem(item)}
                            className="py-1.5 px-2 rounded-lg bg-white/10 hover:bg-white/20 font-mono text-[9px] uppercase text-white flex items-center justify-center gap-1 transition cursor-pointer"
                          >
                            <Eye className="w-3 h-3 text-sky-300" />
                            <span>3D</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTogglePin(item)}
                            className={`py-1.5 px-2 rounded-lg font-mono text-[9px] uppercase flex items-center justify-center gap-1 transition cursor-pointer ${
                              item.is_pinned
                                ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400/35"
                                : "bg-white/[0.04] text-white/75 hover:text-white border border-white/10"
                            }`}
                          >
                            <Pin className="w-3 h-3" />
                            <span>{item.is_pinned ? "Витрина" : "+ Витрина"}</span>
                          </button>

                          {!item.is_special_reward && item.rarity !== "special_reward" && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleSalvageItem(item)}
                                className="col-span-2 py-1.5 px-2 rounded-lg border border-sky-300/30 bg-sky-400/10 hover:bg-sky-400/20 font-mono text-[9px] uppercase font-bold text-sky-200 transition cursor-pointer"
                              >
                                Распылить (+{SALVAGE_CXP_BY_RARITY[item.rarity] || 15} CXP)
                              </button>
                              <button
                                type="button"
                                onClick={() => handleCreateGiftLink(item)}
                                className="col-span-2 py-1.5 px-2 rounded-lg border border-white/12 bg-white/[0.04] hover:bg-white/10 font-mono text-[9px] text-white/75 hover:text-white transition cursor-pointer"
                              >
                                Подарить ссылкой
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              /* Fusion 5 -> 1 Chamber */
              <div className="space-y-6">
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { from: "common", label: "5× Common → Rare" },
                      { from: "rare", label: "5× Rare → Epic" },
                      { from: "epic", label: "5× Epic → Legendary" },
                      { from: "legendary", label: "5× Legendary → Mythic" },
                    ] as const
                  ).map((tier) => {
                    const count = items.filter(
                      (i) => i.rarity === tier.from && !i.is_special_reward
                    ).length;
                    return (
                      <button
                        key={tier.from}
                        type="button"
                        onClick={() => {
                          playClickSound();
                          setFusionRarity(tier.from);
                          setSelectedFusionIds([]);
                        }}
                        className={`px-3.5 py-2 rounded-xl font-mono text-xs transition flex items-center gap-1.5 cursor-pointer ${
                          fusionRarity === tier.from
                            ? "bg-violet-500 text-white font-bold"
                            : "bg-white/[0.05] text-white/70 hover:text-white border border-white/10"
                        }`}
                      >
                        <span>{tier.label}</span>
                        <span className="px-1.5 py-0.2 rounded-full bg-black/40 text-sky-200 text-[10px]">
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="cxr-panel rounded-3xl p-5 sm:p-7 border border-white/12 bg-[#070510]/85 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-mono text-[10px] uppercase tracking-wider text-sky-300 font-bold block">
                        Выбрано {selectedFusionIds.length} из 5
                      </span>
                      <h3 className="font-display font-black text-lg text-white">
                        Результат: 1× {(FUSION_NEXT_RARITY[fusionRarity] || "rare").toUpperCase()} +
                        15 CXP
                      </h3>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={eligibleFusionItems.length < 5}
                        onClick={() => handleAutoSelectFusion(fusionRarity)}
                        className="px-4 py-2 rounded-full border border-sky-300/40 bg-sky-400/12 hover:bg-sky-400/20 font-sans text-xs font-bold text-sky-200 transition disabled:opacity-40 cursor-pointer"
                      >
                        Авто-выбор 5 шт.
                      </button>
                      {selectedFusionIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedFusionIds([])}
                          className="px-3.5 py-2 rounded-full border border-white/15 bg-white/[0.05] text-xs text-white/70 cursor-pointer"
                        >
                          Сбросить
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    {Array.from({ length: 5 }).map((_, slotIdx) => {
                      const selId = selectedFusionIds[slotIdx];
                      const selItem = items.find((i) => i.id === selId);
                      return (
                        <div
                          key={slotIdx}
                          onClick={() => {
                            if (selItem) {
                              setSelectedFusionIds((prev) =>
                                prev.filter((id) => id !== selItem.id)
                              );
                            }
                          }}
                          className={`min-h-[140px] rounded-2xl border p-3 flex flex-col items-center justify-center text-center transition ${
                            selItem
                              ? "border-sky-300/60 bg-sky-400/10 cursor-pointer hover:border-rose-400/60"
                              : "border-dashed border-white/15 bg-black/35 text-white/40"
                          }`}
                        >
                          {selItem ? (
                            <>
                              <img
                                src={selItem.image_url}
                                alt={selItem.item_name}
                                className="w-16 h-16 object-contain mb-2"
                              />
                              <div className="font-display font-bold text-[10px] uppercase text-white line-clamp-1">
                                {selItem.item_name}
                              </div>
                              <div className="font-mono text-[9px] text-sky-300 mt-0.5">
                                #{String(selItem.serial_number).padStart(4, "0")}
                              </div>
                            </>
                          ) : (
                            <span className="font-mono text-[10px] uppercase">
                              Слот 0{slotIdx + 1}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={selectedFusionIds.length !== 5 || isFusing}
                    onClick={handleExecuteFusion}
                    className="w-full py-4 rounded-full btn-energy font-display text-xs sm:text-sm font-black uppercase tracking-wider text-white disabled:opacity-40 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>
                      {isFusing
                        ? "Синтезируем..."
                        : `Синтезировать 1× ${(
                            FUSION_NEXT_RARITY[fusionRarity] || "rare"
                          ).toUpperCase()} (+15 CXP)`}
                    </span>
                  </button>
                </div>

                {eligibleFusionItems.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3">
                    {eligibleFusionItems.map((item) => {
                      const isSel = selectedFusionIds.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            playClickSound();
                            if (isSel) {
                              setSelectedFusionIds((prev) => prev.filter((id) => id !== item.id));
                            } else if (selectedFusionIds.length < 5) {
                              setSelectedFusionIds((prev) => [...prev, item.id]);
                            }
                          }}
                          className={`p-3 rounded-2xl border text-center transition cursor-pointer space-y-2 ${
                            isSel
                              ? "border-sky-300 bg-sky-400/15"
                              : "border-white/10 bg-[#070510]/70 hover:border-white/25"
                          }`}
                        >
                          <img
                            src={item.image_url}
                            alt={item.item_name}
                            className="w-16 h-16 mx-auto object-contain"
                          />
                          <div className="font-display font-bold text-[10px] uppercase text-white truncate">
                            {item.item_name}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ===================================================================
            TAB 5: COLLECTION CATALOG, MY VOUCHERS & LEADERBOARD
            =================================================================== */}
        {activeTab === "collection" && (
          <div className="space-y-8 animate-fade-in">
            {/* My Won Special Vouchers (If Any) */}
            {progression && progression.claims.length > 0 && (
              <div className="cxr-panel rounded-3xl p-5 sm:p-7 border border-amber-400/40 bg-gradient-to-br from-amber-500/12 via-[#080612]/90 to-[#070510] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-widest text-amber-300 font-bold">
                      Мои реальные привилегии лейбла
                    </span>
                    <h2 className="font-display font-black text-xl text-white">
                      Выигранные ваучеры CXRNER MUSIC ({progression.claims.length})
                    </h2>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {progression.claims.map((claim) => (
                    <div
                      key={claim.id}
                      className="p-4 rounded-2xl bg-black/50 border border-amber-400/35 flex items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="font-display font-bold text-sm text-white truncate">
                          {claim.reward_name}
                        </div>
                        <div className="font-mono text-xs text-amber-200 font-bold tracking-wider">
                          {claim.claim_code}
                        </div>
                        <div className="text-[11px] text-white/60">
                          Для активации отправь код{" "}
                          <a
                            href="https://t.me/kazumaiq"
                            target="_blank"
                            rel="noreferrer"
                            className="text-sky-300 underline"
                          >
                            @kazumaiq
                          </a>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(claim.claim_code).catch(() => {});
                          setCopiedClaimId(claim.id);
                          setTimeout(() => setCopiedClaimId(null), 2000);
                        }}
                        className="p-2.5 rounded-xl bg-amber-400 text-[#05040A] hover:brightness-110 transition cursor-pointer shrink-0"
                        title="Скопировать код"
                      >
                        {copiedClaimId === claim.id ? (
                          <Check className="w-4 h-4" />
                        ) : (
                          <Copy className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Complete Collection Catalog */}
            <div className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h2 className="font-display font-black text-2xl text-white">
                    Каталог коллекции ({uniqueCollectedCount}/{DROP_SPECIMENS.length} собрано)
                  </h2>
                  <p className="text-xs text-white/65">
                    Нажмите на любой предмет для 3D-осмотра. Собранные образцы отмечены галочкой.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {[
                    { key: "all", label: "Все" },
                    { key: "special_reward", label: "Ваучеры" },
                    { key: "mythic", label: "Mythic" },
                    { key: "legendary", label: "Legendary" },
                    { key: "epic", label: "Epic" },
                    { key: "rare", label: "Rare" },
                    { key: "common", label: "Common" },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setCatalogRarityFilter(f.key)}
                      className={`px-3 py-1.5 rounded-full font-mono text-[10px] uppercase transition cursor-pointer ${
                        catalogRarityFilter === f.key
                          ? "bg-white text-[#05040A] font-bold"
                          : "bg-white/[0.05] text-white/70 hover:text-white border border-white/10"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                {DROP_SPECIMENS.filter(
                  (s) => catalogRarityFilter === "all" || s.rarity === catalogRarityFilter
                ).map((specimen) => {
                  const theme = RARITY_THEMES[specimen.rarity] || RARITY_THEMES.common;
                  const isOwned = ownedItemIds.has(specimen.item_id);
                  return (
                    <div
                      key={specimen.item_id}
                      onClick={() => handleInspectSpecimen(specimen)}
                      className={`cursor-pointer rounded-2xl p-3 bg-gradient-to-b ${theme.bg} border ${
                        isOwned ? "border-emerald-400/50" : theme.border
                      } transition hover:scale-[1.02] flex flex-col justify-between gap-2.5`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`px-2 py-0.5 rounded-full font-mono text-[8px] font-bold uppercase border ${theme.pillBg}`}
                        >
                          {theme.name}
                        </span>
                        {isOwned ? (
                          <span className="inline-flex items-center gap-0.5 text-[9px] font-mono text-emerald-300 font-bold">
                            <CheckCircle2 className="w-3 h-3" />
                            Собран
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 text-[9px] font-mono text-white/40">
                            <Lock className="w-2.5 h-2.5" />
                            {specimen.drop_chance}
                          </span>
                        )}
                      </div>

                      <div className="relative aspect-square rounded-xl bg-black/50 p-2 flex items-center justify-center">
                        <img
                          src={specimen.image_url}
                          alt={specimen.item_name}
                          className={`w-full h-full object-contain ${
                            isOwned ? "" : "opacity-85"
                          }`}
                        />
                      </div>

                      <div>
                        <h3 className="font-display font-bold text-xs uppercase text-white line-clamp-1">
                          {specimen.item_name}
                        </h3>
                        <p className="text-[11px] text-white/60 line-clamp-2 mt-0.5">
                          {specimen.description}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Hall of Fame Leaderboard */}
            <div className="cxr-panel rounded-3xl p-5 sm:p-7 border border-white/12 bg-[#070510]/85 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-white/10 pb-4">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-widest text-amber-300 font-bold">
                    Топ коллекционеров CXRNER MUSIC
                  </span>
                  <h2 className="font-display font-black text-2xl text-white">
                    Зал Славы CXRNER DROP
                  </h2>
                </div>
                {giftShareUrl && (
                  <div className="px-3 py-1.5 rounded-xl bg-violet-500/15 border border-violet-400/40 font-mono text-[11px] text-white truncate max-w-xs">
                    Подарок: {giftShareUrl}
                  </div>
                )}
              </div>

              <div className="space-y-2.5">
                {leaderboard.map((hunter, idx) => {
                  const rank = hunter.rank || idx + 1;
                  return (
                    <div
                      key={hunter.userId || idx}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border ${
                        rank === 1
                          ? "border-amber-400/45 bg-amber-500/10"
                          : rank === 2
                          ? "border-sky-300/35 bg-sky-400/8"
                          : rank === 3
                          ? "border-violet-400/35 bg-violet-500/8"
                          : "border-white/10 bg-white/[0.02]"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-black/50 border border-white/12 font-mono text-xs font-black flex items-center justify-center shrink-0 text-white">
                          #{rank}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Link
                              href={`/profile/${hunter.username}`}
                              className="font-display font-bold text-sm text-white hover:text-sky-300 truncate transition"
                            >
                              {hunter.displayName}
                            </Link>
                            {hunter.isVerified && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-400/15 text-sky-300 font-mono text-[9px] font-bold">
                                VERIFIED
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-white/55">
                            @{hunter.username} · {hunter.totalArtifacts} артефактов ·{" "}
                            <span className="text-sky-300 font-bold">
                              {hunter.collectorScore} PTS
                            </span>
                          </div>
                        </div>
                      </div>

                      {hunter.topArtifact && (
                        <button
                          type="button"
                          onClick={() => {
                            const spec =
                              DROP_SPECIMENS.find(
                                (s) =>
                                  s.item_id === hunter.topArtifact.item_id ||
                                  s.specimen_code === hunter.topArtifact.specimen_code
                              ) || DROP_SPECIMENS[0];
                            handleInspectSpecimen(spec);
                          }}
                          className="px-3.5 py-2 rounded-xl border border-white/15 bg-white/[0.05] hover:bg-white/12 font-mono text-[10px] text-sky-200 shrink-0 cursor-pointer transition self-start sm:self-auto"
                        >
                          3D: {hunter.topArtifact.name}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Modals */}
      <CaseOpeningModal
        isOpen={isOpeningModalOpen}
        onClose={() => setIsOpeningModalOpen(false)}
        caseConfig={selectedCase}
        userBalance={balance}
        onSuccess={handleCaseSuccess}
        onInspectItem={(item) => setInspectingItem(item)}
        onSalvageItem={handleSalvageItem}
      />

      <DropRatesModal
        isOpen={isRatesModalOpen}
        onClose={() => setIsRatesModalOpen(false)}
        caseConfig={selectedCase}
      />

      <HowToPlayModal
        isOpen={isHelpModalOpen}
        onClose={() => setIsHelpModalOpen(false)}
        onOpenGetCxp={() => {
          setIsHelpModalOpen(false);
          setActiveTab("earn");
        }}
      />

      <GetCxpModal
        isOpen={isGetCxpModalOpen}
        onClose={() => setIsGetCxpModalOpen(false)}
        userBalance={balance}
        completedQuestIds={progression?.quests.completedIds}
      />

      <DropHistoryModal
        isOpen={isHistoryModalOpen}
        onClose={() => setIsHistoryModalOpen(false)}
        history={history}
      />

      <ItemInspectModal
        item={inspectingItem}
        onClose={() => setInspectingItem(null)}
        onTogglePin={handleTogglePin}
        onSalvage={handleSalvageItem}
      />

      <OnboardingTourModal
        isOpen={isTourModalOpen}
        onClose={() => setIsTourModalOpen(false)}
      />
    </div>
  );
}
