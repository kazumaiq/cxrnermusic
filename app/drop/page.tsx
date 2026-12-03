import { Metadata } from "next";
import { getSupabaseServerClient } from "@/lib/supabaseServer";
import {
  getUserInventory,
  getProfileByUserId,
  getCxpWallet,
  getDropHistory,
  getDropProgressionSummary,
} from "@/lib/ecosystemDb";
import type { DropProgressionSummary } from "@/lib/ecosystemTypes";
import DropGameArena from "@/components/drop/DropGameArena";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "CXRNER DROP — Коллекционная игра и награды лейбла",
  description:
    "Зарабатывай CXP за активность, открывай кейсы с 3D-капсулами, собирай коллекцию для CXRNER ID и выигрывай реальные ваучеры CXRNER MUSIC.",
};

export default async function DropGamePage() {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let items: any[] = [];
  let balance = 100;
  let history: any[] = [];
  let progression: DropProgressionSummary | null = null;
  let username = "guest";
  const isLoggedIn = Boolean(user);

  if (user) {
    const [profile, userItems, wallet, userHistory, userProg] = await Promise.all([
      getProfileByUserId(user.id),
      getUserInventory(user.id),
      getCxpWallet(user.id),
      getDropHistory(user.id),
      getDropProgressionSummary(user.id),
    ]);

    items = userItems;
    balance = wallet.balance;
    history = userHistory;
    progression = userProg;
    username = profile?.username || user.email?.split("@")[0] || "artist";
  }

  return (
    <DropGameArena
      initialItems={items}
      initialBalance={balance}
      initialHistory={history}
      initialProgression={progression}
      username={username}
      isLoggedIn={isLoggedIn}
      defaultTab="play"
    />
  );
}
