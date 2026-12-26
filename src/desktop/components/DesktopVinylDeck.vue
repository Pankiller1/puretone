<script setup lang="ts">
import { computed, ref } from 'vue';
import { Icon } from '@iconify/vue';
import iconMusic from '@iconify/icons-tabler/music';
import { useI18n } from '@/i18n';
import { usePlayerStore } from '@/stores/player';
import { vinylArmAngle } from '@/utils/vinylStage';

const props = defineProps<{
  coverUrl: string;
  progress: number;
  motion: boolean;
}>();
const player = usePlayerStore();
const { t } = useI18n();
const failedCover = ref('');
const artwork = computed(() => props.coverUrl === failedCover.value ? '' : props.coverUrl);
const title = computed(() => player.currentSong?.title || t('app.fullName'));
const byline = computed(() =>
  [player.currentSong?.artist, player.currentSong?.album].filter(Boolean).join(' · '),
);
const playing = computed(() => Boolean(player.currentSong && player.isPlaying));
const armAngle = computed(() => vinylArmAngle(props.progress, playing.value).toFixed(2));
</script>

<template>
  <div class="vd-deck" :class="{ 'is-still': !motion }" data-vinyl-deck>
    <div class="vd-sleeve">
      <div class="vd-print">
        <img v-if="artwork" :key="artwork" :src="artwork" alt="" draggable="false" @error="failedCover = artwork" />
        <Icon v-else :icon="iconMusic" class="w-1/4 h-1/4 opacity-60" />
      </div>
      <div class="vd-imprint">
        <h2 class="truncate" :title="title">{{ title }}</h2>
        <p v-if="byline" class="truncate" :title="byline">{{ byline }}</p>
      </div>
    </div>

    <div class="vd-platter">
      <button
        type="button"
        class="vd-disc"
        :class="{ 'is-spinning': playing && !player.isBuffering }"
        :aria-label="t('desktop.dock.playPause')"
        :disabled="!player.currentSong"
        data-vinyl-record
        @click="player.togglePlay()"
      >
        <!-- The lighting stays in the room. Only the pressing and centre label turn. -->
        <span class="vd-grooves" aria-hidden="true" />
        <span class="vd-pressing" aria-hidden="true">
          <span class="vd-label">
            <img v-if="artwork" :key="artwork" :src="artwork" alt="" draggable="false" />
            <Icon v-else :icon="iconMusic" class="w-1/2 h-1/2 opacity-50" />
          </span>
        </span>
        <span class="vd-spindle" aria-hidden="true" />
      </button>

      <svg viewBox="0 0 1000 1000" class="vd-arm" aria-hidden="true">
        <defs>
          <linearGradient id="vd-chrome">
            <stop stop-color="#3c3935"/><stop offset=".1" stop-color="#afa99d"/>
            <stop offset=".25" stop-color="#fff9e9"/><stop offset=".34" stop-color="#e3dbc8"/>
            <stop offset=".6" stop-color="#8a877f"/><stop offset=".78" stop-color="#494742"/>
            <stop offset=".92" stop-color="#bab7ac"/><stop offset="1" stop-color="#615e58"/>
          </linearGradient>
          <linearGradient id="vd-brass" x2=".9" y2=".5">
            <stop stop-color="#8e7250"/><stop offset=".32" stop-color="#f8dfb1"/>
            <stop offset=".62" stop-color="#af8e58"/><stop offset="1" stop-color="#604833"/>
          </linearGradient>
          <linearGradient id="vd-black">
            <stop stop-color="#151413"/><stop offset=".25" stop-color="#525354"/>
            <stop offset=".58" stop-color="#262628"/><stop offset="1" stop-color="#0d0d0e"/>
          </linearGradient>
        </defs>
        <g transform="translate(1060 160)">
          <g v-once>
            <circle r="78" fill="#131312" stroke="#111" stroke-width="6" />
            <circle r="74" fill="url(#vd-chrome)" />
            <circle r="68" fill="#23221f" stroke="#101010" stroke-width="5" />
            <circle r="57" fill="none" stroke="#635e55" stroke-width="2" />
            <circle cx="-53" r="5" fill="#aaa79f" />
            <circle cx="53" r="5" fill="#aaa79f" />
          </g>
          <g class="vd-moving-arm" :style="{ transform: 'rotate(' + armAngle + 'deg)' }" data-vinyl-arm>
            <g v-once>
              <path d="M0 -125 V430 Q0 481 -16 533 L-4 566" stroke="#0d0b09" stroke-width="29" fill="none" />
              <rect x="-13" y="-132" width="26" height="580" rx="12" fill="url(#vd-chrome)" />
              <rect x="-34" y="-137" width="68" height="69" rx="8" fill="url(#vd-black)" stroke="#171514" stroke-width="3" />
              <rect x="-34" y="-124" width="68" height="30" fill="url(#vd-chrome)" />
              <rect x="-34" y="-87" width="68" height="5" fill="url(#vd-brass)" />
              <rect x="-21" y="-30" width="42" height="160" rx="4" fill="url(#vd-black)" />
              <rect x="-21" y="114" width="42" height="11" fill="url(#vd-brass)" />
              <circle r="44" fill="url(#vd-chrome)" stroke="#201d18" stroke-width="5" />
              <circle r="32" stroke="url(#vd-brass)" stroke-width="5" fill="#242424" />
              <circle r="19" fill="url(#vd-chrome)" />
              <path d="M-10 0 H10" stroke="#353331" stroke-width="5" />
              <path d="M0 422 Q0 485 -15 532 L-4 569" stroke="#aaa79f" stroke-width="24" fill="none" />
              <path d="M-5 422 Q-5 485 -20 532 L-9 569" stroke="#ede6da" stroke-width="5" fill="none" />
              <g transform="rotate(-15 0 640)">
                <rect x="-20" y="517" width="40" height="39" rx="5" fill="url(#vd-chrome)" />
                <rect x="-20" y="542" width="40" height="9" fill="url(#vd-brass)" />
                <path d="M-20 554 H20 L30 578 V630 H-30 V578Z" fill="url(#vd-black)" stroke="#0d0c0b" stroke-width="4" />
                <path d="M22 570 H73 V579 H22" fill="url(#vd-chrome)" />
                <rect x="-21" y="607" width="42" height="33" rx="3" fill="url(#vd-brass)" />
                <circle cy="580" cx="-12" r="4" fill="#c7bda5" />
                <circle cy="580" cx="12" r="4" fill="#c7bda5" />
              </g>
            </g>
          </g>
        </g>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.vd-deck {
  position: relative;
  width: min(86cqh, 44cqw, 690px);
  aspect-ratio: 1;
  container-type: inline-size;
  color: #fff6e7;
}

.vd-sleeve {
  position: absolute;
  left: -39%;
  top: 4%;
  width: 92%;
  height: 92%;
  transform: rotate(-6deg);
  background: linear-gradient(115deg, #fff9ec, #e7e1d4 64%, #b9ad99);
  border-radius: 0.7%;
  box-shadow: 0 1px 0 #a1988b, 0 3px 0 #6a6459, 0 5px 9px #0005, 0 30px 50px #0006;
  overflow: hidden;
}

.vd-sleeve::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(90deg, #fff7, #0003 0.6%, #fff4 1.2%, transparent 2.2%),
    linear-gradient(125deg, #fff2, transparent 34%, #10090725);
  box-shadow: inset 0 1px 1px #ffffffbf;
}

.vd-print {
  position: absolute;
  inset: 4.3% 4.3% 21%;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: radial-gradient(ellipse at 26% 10%, var(--stage-accent), transparent 80%),
    linear-gradient(145deg, var(--stage-fluid-1), #15141a);
}

.vd-deck img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  min-height: 0;
  min-width: 0;
}

.vd-imprint {
  position: absolute;
  inset: 79% 21% 0 5%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  color: #26231f;
}

.vd-imprint h2 {
  font-size: clamp(16px, 5.9cqw, 38px);
  letter-spacing: -0.034em;
  font-weight: 700;
  line-height: 1.25;
}

.vd-imprint p {
  font-size: clamp(11px, 3.4cqw, 21px);
  opacity: .76;
  line-height: 1.35;
  margin-top: .6cqw;
}

.vd-platter {
  position: absolute;
  inset: 0;
  left: 28%;
  width: 100%;
  border-radius: 50%;
  box-shadow: -4px 12px 22px #0007, 0 24px 44px #0008, -2px 4px 6px #000a;
}

.vd-disc {
  display: block;
  position: absolute;
  inset: 0;
  width: 100%;
  border-radius: 50%;
  overflow: hidden;
  background: radial-gradient(circle closest-side, #080809 88%, #201f1f 97%, #070708 98%);
  border: 1px solid #827b73;
  box-shadow: inset 1px 1px 2px #ffffff90, inset -2px -2px 4px #000;
  cursor: pointer;
}

.vd-disc:focus-visible { outline: 2px solid #ffe2b2; outline-offset: 5px; }

.vd-grooves,
.vd-pressing,
.vd-label,
.vd-spindle {
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
}

.vd-grooves {
  inset: 1%;
  background:
    repeating-radial-gradient(circle closest-side, #08080b55 0 0.7px, #fff1 1.1px, #0005 1.9px, transparent 2.5px),
    radial-gradient(circle closest-side, #060607 37%, #0000 40% 50%, #0008 51%, #fff1 51.4%, #0000 52% 63%, #0009 64%, #0000 64.9% 79%, #0009 80%, #0000 81% 96%, #111 97%),
    conic-gradient(from 12deg, #0a0a0c, #28282b 29deg, #09090b 60deg, #151519 99deg, #535051 123deg,
      #252322 130deg, #373632 134deg, #101012 158deg, #0b0b0c 190deg, #303036 216deg,
      #0b0b0d 242deg, #1e1d20 279deg, #68645f 304deg, #272626 312deg, #423e3d 318deg, #0a0a0c 348deg);
}

.vd-pressing {
  inset: 0;
  animation: vd-turn 22s linear infinite paused;
  background: conic-gradient(from 17deg, transparent, #fff1 20deg, transparent 70deg, #0002, transparent);
}

.vd-disc.is-spinning .vd-pressing { animation-play-state: running; }

.vd-label {
  inset: 33%;
  display: grid;
  place-items: center;
  overflow: hidden;
  background: var(--stage-fluid-1);
  box-shadow: 0 0 0 1px #000, 0 0 0 .55cqw #191817, 0 0 0 .68cqw #44403d, 0 0 0 1.4cqw #0a090a;
}

.vd-label::after {
  content: '';
  position: absolute;
  inset: 6%;
  border-radius: 50%;
  border: 1px solid #fff5;
}

.vd-spindle {
  inset: 48.4%;
  background: radial-gradient(circle at 30% 20%, #fff9da, #b8b3a9 45%, #383733 80%);
  box-shadow: 0 0 0 2px #161513, 1px 3px 4px #0008;
}

.vd-arm {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
  filter: drop-shadow(.55cqw 1.2cqw .78cqw #000a);
}

.vd-moving-arm {
  transform-box: view-box;
  transform-origin: 0 0;
  transition: transform 640ms cubic-bezier(.25,.8,.3,1);
}

@keyframes vd-turn { to { transform: rotate(360deg); } }

.vd-deck.is-still .vd-pressing { animation: none; }
.vd-deck.is-still .vd-moving-arm { transition: none; }
@media (prefers-reduced-motion: reduce) {
  .vd-pressing { animation: none; }
  .vd-moving-arm { transition: none; }
}
</style>
