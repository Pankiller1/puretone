<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Icon } from '@iconify/vue';
import iconPlayerPauseFilled from '@iconify/icons-tabler/player-pause-filled';
import iconPlayerPlayFilled from '@iconify/icons-tabler/player-play-filled';
import iconRadio from '@iconify/icons-tabler/radio';
import iconRefresh from '@iconify/icons-tabler/refresh';
import iconSparkles from '@iconify/icons-tabler/sparkles';
import iconUser from '@iconify/icons-tabler/user';
import type { PlaylistSummary, Song } from '@/types/music';
import { kugouApi } from '@/services/kugou/kugouEngine';
import {
  backfillMissingPlaylistCovers,
  getPlaylistCacheKey,
} from '@/services/playback/playlistCoverResolver';
import {
  readDailyRecommendSnapshot,
  readPlaylistSnapshot,
  readPlaylistSortPref,
  resolveFavoriteQuickPlaySongs,
  sortPlaylistSongs,
  writeDailyRecommendSnapshot,
} from '@/services/playback/playlistSnapshotCache';
import { useAccountsStore } from '@/stores/accounts';
import { usePlayerStore } from '@/stores/player';
import { usePlaylistsStore } from '@/stores/playlists';
import { useUiStore } from '@/stores/ui';
import { useNetworkStore } from '@/stores/network';
import { useI18n } from '@/i18n';
import { useDesktopStore } from '../desktopState';
import DesktopCoverCard from '../components/DesktopCoverCard.vue';
import DesktopHorizontalShelf from '../components/DesktopHorizontalShelf.vue';
import DesktopSmartImage from '../components/DesktopSmartImage.vue';

defineOptions({ name: 'DesktopHomeView' });

const router = useRouter();
const accounts = useAccountsStore();
const player = usePlayerStore();
const playlistsStore = usePlaylistsStore();
const ui = useUiStore();
const network = useNetworkStore();
const desktop = useDesktopStore();
const { t, effectiveLocale } = useI18n();

const dailySongs = ref<Song[]>([]);
const followNewSongs = ref<Song[]>([]);
const playlists = computed(() => playlistsStore.playlists);
const refreshing = ref(false);

const EN_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const todayLabel = computed(() => {
  const now = new Date();
  if (effectiveLocale.value === 'en') {
    return `${EN_MONTHS[now.getMonth()]} ${now.getDate()}`;
  }
  return `${now.getMonth() + 1}月${now.getDate()}日`;
});

const greetingText = computed(() => {
  const h = new Date().getHours();
  const base =
    h >= 5 && h < 12
      ? t('home.greetingMorning')
      : h >= 12 && h < 18
        ? t('home.greetingAfternoon')
        : t('home.greetingEvening');
  const nick = accounts.activeAccount?.nickname?.trim();
  return nick ? `${base}，${nick}` : base;
});

const dailyHeroCover = computed(() => dailySongs.value[0]?.coverUrl || '');
const isFmLivePlaying = computed(() => player.playMode === 'fm' && player.isPlaying);
const fmHeroCover = computed(() => {
  // 1. Live FM track cover updates in real time on every track change
  if (player.playMode === 'fm' && player.currentSong?.coverUrl) {
    return player.currentSong.coverUrl;
  }
  // 2. Selected style radio station cover when in radio mode
  if (player.fmMode === 'radio' && player.fmStation?.coverUrl) {
    return player.fmStation.coverUrl;
  }
  // 3. Remembered last played FM song cover
  if (player.lastFmSong?.coverUrl) {
    return player.lastFmSong.coverUrl;
  }
  // 4. Deterministic pool/mode-seeded fallback so changing FM style updates cover immediately
  const pool = [
    ...player.recentPlays.filter((s) => Boolean(s.coverUrl)),
    ...dailySongs.value.slice(1).filter((s) => Boolean(s.coverUrl)),
  ];
  if (!pool.length) return '';
  const seed = `${player.fmMode}:${player.fmPoolId}:${player.fmStation?.fmid || ''}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return pool[hash % pool.length]?.coverUrl || '';
});
const fmHeroCaption = computed(() => {
  if (player.playMode === 'fm' && player.currentSong) {
    return `${player.currentSong.title} · ${player.currentSong.artist}`;
  }
  if (player.lastFmSong?.title) {
    return `上次漫游：${player.lastFmSong.title} · ${player.lastFmSong.artist}`;
  }
  return '无尽私人漫游 · 秒切队列';
});
function handleFmHeroPlayClick() {
  if (player.playMode === 'fm' && player.currentSong) {
    void player.togglePlay();
    return;
  }
  void player.playPersonalFm();
}
const dailyPosterFailed = ref(false);
const fmPosterFailed = ref(false);
watch(dailyHeroCover, () => { dailyPosterFailed.value = false; });
watch(fmHeroCover, () => { fmPosterFailed.value = false; });

function formatDuration(sec?: number): string {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (s <= 0) return '--:--';
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function openPlaylist(pl: PlaylistSummary) {
  void router.push({
    path: `/playlist/${encodeURIComponent(pl.globalCollectionId || pl.id)}`,
    query: {
      name: pl.name,
      cover: pl.coverUrl,
      count: String(pl.trackCount),
      listId: pl.listId || '',
      favorite: pl.isFavorite ? '1' : '0',
      owner: pl.isOwner === false ? '0' : '1',
      intro: pl.description || '',
      createUserId: pl.createUserId || '',
      createListId: pl.createListId || '',
    },
  });
}

async function quickPlayPlaylist(pl: PlaylistSummary) {
  const key = getPlaylistCacheKey(pl);
  const snap = await readPlaylistSnapshot(key).catch(() => null);
  const orderSongs = async (raw: Song[]): Promise<Song[]> => {
    if (pl.isFavorite) return resolveFavoriteQuickPlaySongs(raw);
    const mode = await readPlaylistSortPref(key, false);
    return sortPlaylistSongs(raw, mode);
  };
  if (snap?.songs.length) {
    const ordered = await orderSongs(snap.songs);
    void player.playQueue(ordered, 0);
    return;
  }
  try {
    const res = await kugouApi.getPlaylistTracksPaged({
      globalCollectionId: pl.globalCollectionId || pl.id,
      listId: pl.listId,
      page: 1,
      pagesize: 100,
    });
    if (res.songs.length) {
      const ordered = await orderSongs(res.songs);
      void player.playQueue(ordered, 0);
    } else {
      openPlaylist(pl);
    }
  } catch {
    openPlaylist(pl);
  }
}

function onNewSongContextMenu(song: Song, e: MouseEvent) {
  desktop.openContextMenu({
    x: e.clientX,
    y: e.clientY,
    song,
    songs: [song],
    playlistContext: null,
  });
}

async function loadHomeData(force = false) {
  if (force) refreshing.value = true;
  try {
    if (!accounts.isLoggedIn) {
      dailySongs.value = [];
      playlistsStore.reset();
      return;
    }
    const uid = accounts.activeAccount?.userid || '';

    if (uid && !force) {
      const cachedDaily = await readDailyRecommendSnapshot(uid);
      if (cachedDaily?.length) {
        dailySongs.value = cachedDaily;
      }
    }

    const [daily, pls, followFresh] = await Promise.all([
      kugouApi.getEverydayRecommend().catch(() => []),
      playlistsStore.fetchPlaylists(true).catch(() => playlistsStore.playlists),
      kugouApi.getFollowArtistsNewSongs(16).catch(() => []),
    ]);
    if (daily.length > 0) {
      dailySongs.value = daily;
      if (uid) void writeDailyRecommendSnapshot(uid, daily);
    }
    if (followFresh.length > 0) {
      followNewSongs.value = followFresh;
    }

    void backfillMissingPlaylistCovers(pls);

    const fav = pls.find((p) => p.isFavorite);
    if (fav && fav.listId) {
      const favKey = getPlaylistCacheKey(fav);
      const snap = await readPlaylistSnapshot(favKey);
      if (snap?.songs.length) {
        void player.syncFavoritesFromPlaylist(fav.listId, snap.songs, fav.globalCollectionId);
      } else {
        kugouApi
          .getPlaylistTracksPaged({
            globalCollectionId: fav.globalCollectionId,
            listId: fav.listId,
            page: 1,
            pagesize: 300,
          })
          .then((res) => player.syncFavoritesFromPlaylist(fav.listId!, res.songs, fav.globalCollectionId))
          .catch(() => {});
      }
    }
  } finally {
    refreshing.value = false;
  }
}

onMounted(() => void loadHomeData());
watch(() => accounts.activeAccount?.userid, () => void loadHomeData());
watch(
  () => network.lastRecoveredAt,
  (ts) => {
    if (!ts) return;
    if (accounts.isLoggedIn && !dailySongs.value.length) {
      void loadHomeData();
    }
  },
);
</script>

<template>
  <div class="h-full overflow-y-auto overflow-x-hidden dt-scroll px-7 pt-6 pb-28 select-none relative" data-desktop-home-view>
    <div class="dt-ambient-top-glow" aria-hidden="true" />
    <div class="dt-stage-container relative z-10 min-w-0">
      <!-- Apple Music Editorial Greeting Header -->
      <header class="flex items-end justify-between gap-4 pb-4 border-b border-[var(--hairline)]">
        <div class="min-w-0">
          <div class="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--text-tertiary)] mb-1">
            {{ todayLabel }} · MELUNE
          </div>
          <h1 class="dt-apple-title truncate">
            {{ greetingText }}
          </h1>
        </div>

        <div class="flex items-center gap-2 shrink-0 pb-0.5">
          <button
            v-if="!accounts.isLoggedIn"
            type="button"
            class="h-8 px-3.5 rounded-full border-0 bg-[var(--accent)] text-[var(--accent-fg)] hover:brightness-108 active:scale-[0.985] text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer transition-all duration-120 shadow-xs"
            @click="ui.loginModalOpen = true"
          >
            <Icon :icon="iconUser" class="w-3.5 h-3.5" />
            <span>{{ t('desktop.home.loginSyncBtn') }}</span>
          </button>

          <button
            type="button"
            class="w-8 h-8 rounded-full border border-[var(--hairline)] bg-[var(--bg-card)] hover:bg-[var(--dt-hover-row)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center cursor-pointer transition-colors duration-120"
            :title="t('desktop.home.refresh')"
            :disabled="refreshing"
            @click="loadHomeData(true)"
          >
            <Icon :icon="iconRefresh" class="w-3.5 h-3.5" :class="{ 'animate-spin': refreshing }" />
          </button>
        </div>
      </header>

      <!-- 1. Apple Music Top Picks for You — Full-Bleed Magazine Editorial Posters -->
      <section class="mt-6" data-desktop-home-editorial-picks>
        <div class="flex items-center justify-between mb-3.5">
          <h2 class="dt-apple-section-title">为你精选</h2>
          <span class="text-[11.5px] font-medium text-[var(--text-tertiary)]">每日更新 · 专属声场</span>
        </div>

        <div class="dt-editorial-duo-grid grid gap-5">
          <!-- Editorial Magazine Poster 1: Daily Mix -->
          <article class="group flex flex-col min-w-0 cursor-pointer" @click="router.push('/daily')">
            <div class="mb-2 min-w-0">
              <div class="text-[10.5px] font-bold uppercase tracking-[0.09em] am-accent-text">
                {{ todayLabel }} · DAILY MIX
              </div>
              <div class="text-[15.5px] font-bold text-[var(--text-primary)] truncate leading-snug mt-0.5">
                {{ t('home.dailyCurated') }}
              </div>
              <div class="text-[12px] text-[var(--text-secondary)] truncate">
                {{ dailySongs.length ? t('desktop.home.dailyReady', { count: dailySongs.length }) : t('desktop.home.dailyFallback') }}
              </div>
            </div>

            <div
              class="dt-apple-poster dt-apple-poster-daily relative h-[220px] rounded-[18px] overflow-hidden shadow-[0_12px_32px_rgba(15,23,42,0.13)] dark:shadow-[0_16px_38px_rgba(0,0,0,0.52)] ring-1 ring-inset ring-black/6 dark:ring-white/12 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:shadow-[0_18px_42px_rgba(15,23,42,0.22)]"
            >
              <!-- Full-bleed cover art if available -->
              <img
                v-if="dailyHeroCover && !dailyPosterFailed"
                :src="dailyHeroCover"
                alt=""
                referrerpolicy="no-referrer"
                class="absolute inset-0 w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                @error="dailyPosterFailed = true"
              />
              <!-- Artistic Apple Music Station Typography Overlay when no cover yet -->
              <div v-else class="absolute inset-x-0 top-0 bottom-[66px] px-5 pt-4 pb-2 flex flex-col justify-between pointer-events-none">
                <div class="flex items-center gap-1.5 text-white/85 text-[10.5px] font-bold tracking-[0.14em] uppercase">
                  <Icon :icon="iconSparkles" class="w-3.5 h-3.5" />
                  <span>MELUNE CURATED</span>
                </div>
                <div class="text-white/95 text-[28px] font-black tracking-tight leading-[1.04] drop-shadow-sm">
                  Daily<br />Mix
                </div>
              </div>

              <!-- Atmospheric bottom frosted glass caption bar -->
              <div
                class="absolute inset-x-0 bottom-0 px-4 py-3.5 bg-gradient-to-t from-black/78 via-black/48 to-transparent flex items-end justify-between gap-3"
              >
                <div class="min-w-0">
                  <div class="text-[12.5px] font-semibold text-white truncate">
                    {{ dailySongs[0] ? `${dailySongs[0].title} · ${dailySongs[0].artist}` : '根据你的红心与听歌习惯每日定制' }}
                  </div>
                  <div class="text-[11px] text-white/75 truncate mt-0.5">
                    {{ dailySongs.length ? `精选 ${dailySongs.length} 首今日灵感单曲` : '登录后解锁 30 首专属每日推荐' }}
                  </div>
                </div>
                <button
                  type="button"
                  class="w-10 h-10 rounded-full border border-white/25 bg-white/20 hover:bg-white text-white hover:text-[#111318] backdrop-blur-md flex items-center justify-center cursor-pointer transition-all duration-120 shrink-0 shadow-md"
                  :title="t('desktop.hero.playAll')"
                  @click.stop="dailySongs.length ? player.playQueue(dailySongs, 0) : router.push('/daily')"
                >
                  <Icon :icon="iconPlayerPlayFilled" class="w-4.5 h-4.5 translate-x-[0.5px]" />
                </button>
              </div>
            </div>
          </article>

          <!-- Editorial Magazine Poster 2: Personal FM Radio -->
          <article class="group flex flex-col min-w-0 cursor-pointer" @click="router.push('/fm')">
            <div class="mb-2 min-w-0">
              <div class="text-[10.5px] font-bold uppercase tracking-[0.09em] text-[var(--tone-success-fg)]">
                PERSONAL STATION · LIVE
              </div>
              <div class="text-[15.5px] font-bold text-[var(--text-primary)] truncate leading-snug mt-0.5">
                {{ t('home.fmTitle') }}
              </div>
              <div class="text-[12px] text-[var(--text-secondary)] truncate">
                {{ player.fmSummaryLabel }}
              </div>
            </div>

            <div
              class="dt-apple-poster dt-apple-poster-fm relative h-[220px] rounded-[18px] overflow-hidden shadow-[0_12px_32px_rgba(15,23,42,0.13)] dark:shadow-[0_16px_38px_rgba(0,0,0,0.52)] ring-1 ring-inset ring-black/6 dark:ring-white/12 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:shadow-[0_18px_42px_rgba(15,23,42,0.22)]"
            >
              <Transition name="fm-cover-fade">
                <img
                  v-if="fmHeroCover && !fmPosterFailed"
                  :key="fmHeroCover"
                  :src="fmHeroCover"
                  alt=""
                  referrerpolicy="no-referrer"
                  class="absolute inset-0 w-full h-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                  @error="fmPosterFailed = true"
                />
              </Transition>
              <div v-if="!fmHeroCover || fmPosterFailed" class="absolute inset-x-0 top-0 bottom-[66px] px-5 pt-4 pb-2 flex flex-col justify-between pointer-events-none">
                <div class="flex items-center gap-1.5 text-white/85 text-[10.5px] font-bold tracking-[0.14em] uppercase">
                  <Icon :icon="iconRadio" class="w-3.5 h-3.5" />
                  <span>INFINITE RADIO</span>
                </div>
                <div class="text-white/95 text-[28px] font-black tracking-tight leading-[1.04] drop-shadow-sm">
                  Personal<br />Station
                </div>
              </div>

              <div
                class="absolute inset-x-0 bottom-0 px-4 py-3.5 bg-gradient-to-t from-black/78 via-black/48 to-transparent flex items-end justify-between gap-3"
              >
                <div class="min-w-0 flex items-center gap-2">
                  <button
                    type="button"
                    class="h-8 px-3.5 rounded-full border border-white/25 bg-white/18 hover:bg-white/28 text-white backdrop-blur-md text-[11.5px] font-semibold cursor-pointer transition-colors duration-120 shrink-0"
                    @click.stop="router.push('/fm')"
                  >
                    切换电台风格
                  </button>
                  <span class="text-[11px] text-white/80 truncate">{{ fmHeroCaption }}</span>
                </div>
                <button
                  type="button"
                  class="w-10 h-10 rounded-full border border-white/25 bg-white/20 hover:bg-white text-white hover:text-[#111318] backdrop-blur-md flex items-center justify-center cursor-pointer transition-all duration-120 shrink-0 shadow-md"
                  :title="isFmLivePlaying ? '暂停私人电台' : '开始漫游电台'"
                  @click.stop="handleFmHeroPlayClick"
                >
                  <Icon
                    :icon="isFmLivePlaying ? iconPlayerPauseFilled : iconPlayerPlayFilled"
                    class="w-4.5 h-4.5"
                    :class="isFmLivePlaying ? '' : 'translate-x-[0.5px]'"
                  />
                </button>
              </div>
            </div>
          </article>
        </div>
      </section>

      <!-- 3. Your Playlists Gallery (Zero-Broken-Cover Horizontal Shelf) -->
      <div v-if="playlists.length" class="mt-9" data-desktop-home-playlists>
        <DesktopHorizontalShelf
          :title="t('home.yourPlaylists')"
          :action-label="`${t('desktop.home.viewAll')} (${playlists.length})`"
          :clickable-title="true"
          @title-click="router.push('/library')"
          @action-click="router.push('/library')"
        >
          <div v-for="pl in playlists.slice(0, 14)" :key="pl.id" class="w-[172px] shrink-0">
            <DesktopCoverCard
              :title="pl.name"
              :subtitle="t('common.totalSongs', { count: pl.trackCount })"
              :playlist-key="getPlaylistCacheKey(pl)"
              :cover-url="pl.coverUrl"
              @open="openPlaylist(pl)"
              @play="quickPlayPlaylist(pl)"
            />
          </div>
        </DesktopHorizontalShelf>
      </div>

      <!-- 6. Recently Played Gallery -->
      <div v-if="player.recentPlays.length" class="mt-9" data-desktop-home-recent>
        <DesktopHorizontalShelf
          :title="t('home.recentPlays')"
          :action-label="t('desktop.home.viewAll')"
          :clickable-title="true"
          @title-click="router.push('/recent')"
          @action-click="router.push('/recent')"
        >
          <div v-for="(song, idx) in player.recentPlays.slice(0, 12)" :key="`${song.id}-${idx}`" class="w-[172px] shrink-0">
            <DesktopCoverCard
              :title="song.title"
              :subtitle="song.artist"
              :cover-url="song.coverUrl"
              @open="player.playSong(song)"
              @play="player.playSong(song)"
            />
          </div>
        </DesktopHorizontalShelf>
      </div>

      <!-- 8. Followed Artists New Releases -->
      <section v-if="accounts.isLoggedIn && followNewSongs.length" class="mt-9" data-desktop-home-follow-new>
        <div class="flex items-center justify-between mb-3.5">
          <h2 class="dt-apple-section-title">
            {{ t('desktop.home.followNewTitle') }}
          </h2>
          <button
            type="button"
            class="h-7 px-3 rounded-full border border-[var(--hairline)] bg-[var(--bg-card)] hover:bg-[var(--dt-hover-row)] text-[12px] font-semibold text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer transition-colors duration-120"
            @click="player.playQueue(followNewSongs, 0)"
          >
            <Icon :icon="iconPlayerPlayFilled" class="w-3 h-3 am-accent-text" />
            <span>{{ t('desktop.hero.playAll') }}</span>
          </button>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-x-4 gap-y-1">
          <div
            v-for="(song, idx) in followNewSongs.slice(0, 8)"
            :key="`fnew-${song.hash || song.id}-${idx}`"
            class="group h-[58px] px-2.5 rounded-[11px] hover:bg-[var(--dt-hover-row)] flex items-center gap-3 cursor-pointer transition-colors duration-120"
            @click="player.playQueue(followNewSongs, idx)"
            @contextmenu.prevent="onNewSongContextMenu(song, $event)"
          >
            <div class="relative w-11 h-11 rounded-[9px] overflow-hidden bg-[var(--bg-subtle)] shrink-0">
              <DesktopSmartImage :src="song.coverUrl" :alt="song.title" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="text-[13.5px] font-semibold text-[var(--text-primary)] truncate">{{ song.title }}</div>
              <div class="text-[11.5px] text-[var(--text-secondary)] truncate mt-0.5">{{ song.artist }}</div>
            </div>
            <span class="text-[11.5px] tabular-nums text-[var(--text-tertiary)] shrink-0 pr-1">
              {{ formatDuration(song.duration) }}
            </span>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.dt-editorial-duo-grid {
  grid-template-columns: minmax(0, 1fr);
}

@container dtstage (min-width: 600px) {
  .dt-editorial-duo-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.dt-apple-poster-daily {
  background:
    radial-gradient(circle at 18% 18%, rgba(164, 198, 255, 0.56) 0%, transparent 52%),
    radial-gradient(circle at 86% 24%, rgba(250, 74, 125, 0.42) 0%, transparent 54%),
    linear-gradient(142deg, #3a61d6 0%, #24388c 48%, #151b3b 100%);
}

.dt-apple-poster-fm {
  background:
    radial-gradient(circle at 22% 16%, rgba(110, 231, 183, 0.50) 0%, transparent 50%),
    radial-gradient(circle at 84% 28%, rgba(56, 189, 248, 0.45) 0%, transparent 54%),
    linear-gradient(142deg, #0d9473 0%, #0f5d63 50%, #102a38 100%);
}

</style>
