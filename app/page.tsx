import Link from "next/link";
import { ArrowRight, ArrowUpRight, Radio, Send, Sparkles, Globe, Disc3, Snowflake } from "lucide-react";
import Container from "../components/Container";
import ScrollChoreographer from "../components/visual/ScrollChoreographer";
import InteractiveAudioPreview from "../components/InteractiveAudioPreview";
import VinylCanvas from "../components/3d/VinylCanvas";
import CxrnerDropHeroCard from "../components/drop/CxrnerDropHeroCard";
import CxrnerDropShowcaseSection from "../components/drop/CxrnerDropShowcaseSection";
import BeatLaunchpad from "../components/visual/BeatLaunchpad";
import CxrnerLinkSection from "../components/CxrnerLinkSection";
import ReleasesCatalog from "../components/ReleasesCatalog";
import ArtistsShowcase from "../components/ArtistsShowcase";
import DistributionSection from "../components/DistributionSection";
import WhyCxrnerSection from "../components/WhyCxrnerSection";
import FaqAccordion from "../components/FaqAccordion";
import { getReleases } from "../lib/releases";
import { getArtists } from "../lib/artists";
import { getFeaturedRelease } from "../lib/featured";
import { listPublicArtistProfiles } from "../lib/ecosystemDb";
import { faqItems } from "../data/site";

export const revalidate = 60;

const DEFAULT_HERO_TRACK = {
  title: "The Sadness of Reality",
  artist: "Neimeks",
  cover: "/covers/the-sadness-of-reality.jpg",
  audioSrc: "/audio/the-sadness-of-reality.mp3",
  genre: "Electronic / Atmospheric",
  yandexUrl: "https://music.yandex.ru/album/44422385",
  artistUrl: "https://music.yandex.ru/artist/25572730",
};

const LABEL_METRICS = [
  { code: "01", value: "900K+", label: "СТРИМОВ", sub: "Глобальные прослушивания" },
  { code: "02", value: "280+", label: "АРТИСТОВ", sub: "Независимые резиденты" },
  { code: "03", value: "350+", label: "РЕЛИЗОВ", sub: "Активный каталог лейбла" },
  { code: "04", value: "150+", label: "ПЛАТФОРМ", sub: "Яндекс, VK, Spotify, Apple" },
];

export default async function HomePage() {
  const [releases, artists, featured, cxrnerProfiles] = await Promise.all([
    getReleases(),
    getArtists(),
    getFeaturedRelease(),
    listPublicArtistProfiles(100).catch(() => []),
  ]);

  const matchedHeroRelease = releases.find(
    (r) =>
      r.title.toLowerCase() === (featured?.title || "").toLowerCase() ||
      r.artist.toLowerCase() === (featured?.artist || "").toLowerCase()
  );

  const heroTrack = {
    title: featured?.title || DEFAULT_HERO_TRACK.title,
    artist: featured?.artist || DEFAULT_HERO_TRACK.artist,
    cover: featured?.cover || DEFAULT_HERO_TRACK.cover,
    audioSrc:
      !featured?.title ||
      featured.title.toLowerCase().includes("sadness of reality")
        ? DEFAULT_HERO_TRACK.audioSrc
        : undefined,
    genre: DEFAULT_HERO_TRACK.genre,
    yandexUrl:
      matchedHeroRelease?.links?.find((l) =>
        l.label.toLowerCase().includes("яндекс")
      )?.href || DEFAULT_HERO_TRACK.yandexUrl,
    artistUrl: DEFAULT_HERO_TRACK.artistUrl,
  };

  // Build map from normalized artist name / id -> CXRNER ID username for showcase integration
  const cxrnerIdByName: Record<string, { username: string; isVerified: boolean }> = {};
  for (const prof of cxrnerProfiles) {
    const info = { username: prof.username, isVerified: Boolean(prof.is_artist_verified) };
    if (prof.username) {
      cxrnerIdByName[prof.username.trim().toLowerCase()] = info;
    }
    if (prof.display_name) {
      cxrnerIdByName[prof.display_name.trim().toLowerCase()] = info;
    }
  }

  return (
    <div className="relative min-h-[100svh] text-white selection:bg-[#8737FF] selection:text-white">
      <ScrollChoreographer />

      {/* =================================================================
          01 // HERO STAGE (Clean Studio Composition + 3D Vinyl Showcase)
          ================================================================= */}
      <section
        id="hero"
        className="relative min-h-[100svh] flex items-center pt-24 sm:pt-28 pb-16 sm:pb-24 overflow-hidden"
      >
        <Container className="relative z-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-10 items-center">
            {/* Left Studio Column */}
            <div className="lg:col-span-7 space-y-6 sm:space-y-8">
              <div className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-sky-400/[0.08] border border-sky-300/25 backdrop-blur-xl">
                <Snowflake className="w-3.5 h-3.5 text-sky-300" />
                <span className="font-sans text-xs font-semibold text-sky-100">
                  Winter Edition &rsquo;26–&rsquo;27 · Независимый лейбл · Роялти 70/30
                </span>
              </div>

              <div className="space-y-3.5">
                <h1 className="font-display font-extrabold text-[13vw] sm:text-7xl xl:text-[84px] tracking-[-0.03em] leading-[0.94] text-white">
                  <span className="block text-white">CXRNER</span>
                  <span className="block text-violet-energy">MUSIC</span>
                </h1>
                <p className="text-sm sm:text-base lg:text-lg text-[#E6E1FA]/90 max-w-xl leading-relaxed font-sans pt-1">
                  Выпускайте треки на 150+ площадок мира за 2 минуты, создавайте умные смарт-ссылки и отслеживайте каждый этап прямо в Telegram.
                </p>
              </div>

              {/* Primary CTAs */}
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/submit-release"
                  className="btn-void-primary px-6 sm:px-8 py-3.5 sm:py-4 text-xs sm:text-sm font-sans normal-case tracking-normal"
                >
                  <span>Выпустить первый релиз</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>

                <Link
                  href="/dashboard"
                  className="btn-void-ghost px-6 sm:px-7 py-3.5 sm:py-4 text-xs sm:text-sm font-sans normal-case tracking-normal text-white"
                >
                  <span>Личный кабинет</span>
                  <ArrowUpRight className="w-4 h-4" />
                </Link>
              </div>

              {/* Dual Ecosystem Service Dock (LINK + DROP) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 max-w-2xl">
                <Link
                  href="/link"
                  className="group relative flex items-center justify-between gap-3.5 p-4 sm:p-5 rounded-2xl bg-[#0D1324]/75 border border-sky-400/25 hover:border-sky-300/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_16px_36px_rgba(4,3,14,0.5)] hover:-translate-y-0.5 transition-all duration-300 overflow-hidden backdrop-blur-xl"
                >
                  <div className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full bg-sky-400/12 blur-2xl group-hover:bg-sky-400/25 transition-colors" />
                  <div className="relative z-10 flex items-center gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-sky-400/12 border border-sky-300/30 flex items-center justify-center text-sky-300 shrink-0">
                      <Radio className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-display font-extrabold text-sm text-white">
                          CXRNER LINK
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-sky-300 text-[10px] font-sans font-extrabold text-[#0B0718]">
                          FREE
                        </span>
                      </div>
                      <p className="font-sans text-xs text-[#DED8F6]/85 truncate">
                        Смарт-ссылки · Pre-save · Клики
                      </p>
                    </div>
                  </div>
                  <div className="relative z-10 w-8 h-8 rounded-full bg-white/10 border border-white/15 flex items-center justify-center text-white group-hover:bg-sky-300 group-hover:text-[#0B0718] transition-all shrink-0">
                    <ArrowRight className="w-3.5 h-3.5" />
                  </div>
                </Link>

                <CxrnerDropHeroCard />
              </div>
            </div>

            {/* Right Studio Stage: Single Clean 3D Vinyl + Studio Audio Player */}
            <div className="lg:col-span-5 flex flex-col gap-4">
              <div className="cxr-panel-chrome rounded-3xl p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
                  <div className="flex items-center gap-2 font-sans text-xs font-semibold text-[#E6E1FA]">
                    <Disc3 className="w-4 h-4 text-[#C084FC]" />
                    <span>Выбор редакции · 24-bit</span>
                  </div>
                  <span className="inline-flex items-center gap-1.5 font-sans text-[11px] font-bold text-sky-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-300 animate-pulse" />
                    LIVE
                  </span>
                </div>

                <div className="w-full max-w-[300px] sm:max-w-[330px] mx-auto py-1">
                  <VinylCanvas
                    featuredTitle={heroTrack.title}
                    featuredArtist={heroTrack.artist}
                    featuredCover={heroTrack.cover}
                  />
                </div>

                <InteractiveAudioPreview track={heroTrack} />
              </div>
            </div>
          </div>
        </Container>
      </section>

      {/* Architectural Ticker Band */}
      <div className="relative z-10 border-y border-white/10 bg-[#05040A]/75 backdrop-blur-xl py-3.5 overflow-hidden select-none">
        <div className="flex items-center gap-10 whitespace-nowrap animate-marquee font-mono text-[11px] uppercase tracking-[0.26em] text-[#D9D9E2]/60">
          <span>❄️ CXRNER WINTER EDITION 2027</span>
          <span className="text-sky-300">✦</span>
          <span>70 / 30 TRANSPARENT ROYALTY</span>
          <span className="text-[#C084FC]">◆</span>
          <span>150+ STREAMING DSPs</span>
          <span className="text-sky-300">✦</span>
          <span>CXRNER LINK SMART ROUTING</span>
          <span className="text-[#C084FC]">◆</span>
          <span>CXRNER DROP SPECIMEN ARCHIVE</span>
          <span className="text-[#00F0FF]">◆</span>
          <span>CXRNER ID ARTISTS NETWORK</span>
          <span className="text-[#B46BFF]">◆</span>
          <span>24–72H MODERATION PIPELINE</span>
        </div>
      </div>

      {/* =================================================================
          02 // ABOUT & TELEMETRY
          ================================================================= */}
      <section id="about" className="relative z-10 py-24 sm:py-32">
        <Container className="space-y-14">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="space-y-3">
              <span className="font-sans text-xs font-bold uppercase tracking-wider text-[#C084FC]">
                Цифры лейбла
              </span>
              <h2 className="font-display font-extrabold text-3xl sm:text-5xl tracking-tight text-white">
                Масштаб <span className="text-violet-energy">CXRNER</span>
              </h2>
            </div>
            <p className="text-sm sm:text-base text-[#E6E1FA] max-w-md leading-relaxed">
              Независимая инфраструктура нового поколения: дистрибуция без скрытых
              комиссий, быстрая модерация и единый кабинет артиста.
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-5">
            {LABEL_METRICS.map((m) => (
              <div
                key={m.code}
                className="cxr-panel rounded-2xl p-5 sm:p-7 space-y-3 hover:border-[#C084FC]/50 transition"
              >
                <div className="flex items-center justify-between font-mono text-xs text-[#BFB6E8]">
                  <span>{m.code}</span>
                  <Globe className="w-4 h-4 text-[#22D3EE]" />
                </div>
                <div className="font-display font-extrabold text-3xl sm:text-5xl text-white tracking-tight">
                  {m.value}
                </div>
                <div>
                  <div className="font-sans text-xs font-bold uppercase tracking-wider text-[#C084FC]">
                    {m.label}
                  </div>
                  <div className="text-xs text-[#DED8F6] mt-0.5">{m.sub}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Embedded Beat Studio Launchpad */}
          <div id="beatpad" className="pt-2">
            <BeatLaunchpad />
          </div>
        </Container>
      </section>

      <div className="cxr-hairline-h opacity-50" />

      {/* =================================================================
          03 // CXRNER LINK SHOWCASE
          ================================================================= */}
      <section id="cxrner-link" className="relative z-10 py-24 sm:py-32">
        <Container>
          <CxrnerLinkSection />
        </Container>
      </section>

      <div className="cxr-hairline-h opacity-50" />

      {/* =================================================================
          04 // CXRNER DROP ARCHIVE SHOWCASE (REAL ZIP SPECIMENS)
          ================================================================= */}
      <section id="cxrner-drop" className="relative z-10 py-24 sm:py-32">
        <Container>
          <CxrnerDropShowcaseSection />
        </Container>
      </section>

      <div className="cxr-hairline-h opacity-50" />

      {/* =================================================================
          05 // RELEASES CATALOG
          ================================================================= */}
      <section id="releases" className="relative z-10 py-24 sm:py-32">
        <Container className="space-y-10">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-2">
              <span className="font-sans text-xs font-bold uppercase tracking-wider text-[#22D3EE]">
                Официальный каталог
              </span>
              <h2 className="font-display font-extrabold text-3xl sm:text-5xl tracking-tight text-white">
                Последние <span className="text-violet-energy">релизы</span>
              </h2>
            </div>
            <Link
              href="/submit-release"
              className="btn-void-ghost px-5 py-2.5 text-[11px] self-start md:self-auto"
            >
              <span>Выпустить релиз</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <ReleasesCatalog initialReleases={releases} cxrnerIdMap={cxrnerIdByName} />
        </Container>
      </section>

      <div className="cxr-hairline-h opacity-50" />

      {/* =================================================================
          06 // ARTISTS ROSTER
          ================================================================= */}
      <section id="artists" className="relative z-10 py-24 sm:py-32">
        <Container className="space-y-10">
          <div className="space-y-2">
            <span className="font-sans text-xs font-bold uppercase tracking-wider text-[#C084FC]">
              Резиденты лейбла
            </span>
            <h2 className="font-display font-extrabold text-3xl sm:text-5xl tracking-tight text-white">
              Артисты <span className="text-violet-energy">CXRNER</span>
            </h2>
          </div>
          <ArtistsShowcase artists={artists} cxrnerIdMap={cxrnerIdByName} />
        </Container>
      </section>

      <div className="cxr-hairline-h opacity-50" />

      {/* =================================================================
          07 // DISTRIBUTION PIPELINE
          ================================================================= */}
      <section id="distribution" className="relative z-10 py-24 sm:py-32">
        <Container className="space-y-10">
          <div className="space-y-2">
            <span className="font-sans text-xs font-bold uppercase tracking-wider text-[#22D3EE]">
              Глобальная дистрибуция
            </span>
            <h2 className="font-display font-extrabold text-3xl sm:text-5xl tracking-tight text-white">
              Релиз на <span className="text-violet-energy">150+ площадках</span>
            </h2>
          </div>
          <DistributionSection />
        </Container>
      </section>

      <div className="cxr-hairline-h opacity-50" />

      {/* =================================================================
          08 // WHY CXRNER & FAQ
          ================================================================= */}
      <section id="why-cxrner" className="relative z-10 py-24 sm:py-32">
        <Container className="space-y-20">
          <div className="space-y-10">
            <div className="space-y-2">
              <span className="font-sans text-xs font-bold uppercase tracking-wider text-[#C084FC]">
                Преимущества
              </span>
              <h2 className="font-display font-extrabold text-3xl sm:text-5xl tracking-tight text-white">
                Условия <span className="text-violet-energy">работы</span>
              </h2>
            </div>
            <WhyCxrnerSection />
          </div>

          <div id="faq" className="space-y-8 pt-6">
            <div className="text-center space-y-2">
              <span className="font-sans text-xs font-bold uppercase tracking-wider text-[#22D3EE]">
                Частые вопросы
              </span>
              <h2 className="font-display font-extrabold text-3xl sm:text-4xl tracking-tight text-white">
                Ответы для артистов
              </h2>
            </div>
            <FaqAccordion items={faqItems} />
          </div>
        </Container>
      </section>

      {/* =================================================================
          09 // FINAL PORTAL CTA
          ================================================================= */}
      <section id="send-release" className="relative z-10 py-20 sm:py-28">
        <Container>
          <div className="cxr-panel-chrome rounded-3xl p-8 sm:p-16 text-center space-y-7 relative overflow-hidden">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-200/40 to-transparent" />
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-sky-400/[0.08] border border-sky-300/25 font-sans text-xs font-semibold text-sky-100">
              <Snowflake className="w-3.5 h-3.5 text-sky-300" />
              <span>Приём релизов на зиму &rsquo;26–&rsquo;27 открыт</span>
            </div>

            <h2 className="font-display font-black text-3xl sm:text-5xl md:text-6xl tracking-tight text-white leading-[0.98] max-w-3xl mx-auto">
              Готов выпустить релиз с <span className="text-violet-energy">CXRNER</span>?
            </h2>

            <p className="text-xs sm:text-base text-[#D9D9E2]/70 max-w-xl mx-auto leading-relaxed">
              Загрузите аудио и обложку за 2 минуты. Модерация до 72 часов,
              присвоение UPC/ISRC и полный контроль в личном кабинете.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link
                href="/submit-release"
                className="btn-void-primary px-8 py-4 text-xs"
              >
                <Sparkles className="w-4 h-4" />
                <span>Отправить заявку онлайн</span>
                <ArrowRight className="w-4 h-4" />
              </Link>

              <a
                href="https://t.me/moder_cxrner_bot"
                target="_blank"
                rel="noopener noreferrer"
                className="btn-void-ghost px-7 py-4 text-xs"
              >
                <Send className="w-4 h-4 text-[#B46BFF]" />
                <span>Telegram-бот модерации</span>
              </a>
            </div>
          </div>
        </Container>
      </section>
    </div>
  );
}
