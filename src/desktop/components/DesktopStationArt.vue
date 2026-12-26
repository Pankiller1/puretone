<script setup lang="ts">
import { useId } from 'vue';

defineProps<{ station: 'daily' | 'fm' }>();
const id = useId();
</script>

<template>
  <!-- The square album sits over the sun or the moon when artwork is available. -->
  <svg viewBox="0 0 600 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <template v-if="station === 'daily'">
      <defs>
        <radialGradient :id="id + '-sky'" cx="72%" cy="64%" r="87%">
          <stop stop-color="#ffe88a" />
          <stop offset=".35" stop-color="#ff9660" />
          <stop offset=".75" stop-color="#fd3758" />
          <stop offset="1" stop-color="#dc1251" />
        </radialGradient>
        <linearGradient :id="id + '-sun'" x2="0" y2="1">
          <stop stop-color="#fffde7" />
          <stop offset="1" stop-color="#ffca5d" />
        </linearGradient>
        <linearGradient :id="id + '-sea'" x2="0" y2="1">
          <stop stop-color="#ff8647" />
          <stop offset=".4" stop-color="#fc3457" />
          <stop offset="1" stop-color="#be0b50" />
        </linearGradient>
        <linearGradient :id="id + '-light'">
          <stop stop-color="#ffb57c" stop-opacity="0" />
          <stop offset=".72" stop-color="#fff7a6" />
          <stop offset="1" stop-color="#ffc780" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path :fill="`url(#${id}-sky)`" d="M0 0h600v320H0z" />
      <circle cx="430" cy="157" r="107" :fill="`url(#${id}-sun)`" />
      <path fill="#ff6a58" d="M0 187Q100 120 240 173T600 144V240H0Z" />
      <path fill="#fe4458" d="M0 152C126 150 169 231 306 194S533 150 600 182V230H0Z" />
      <path :fill="`url(#${id}-sea)`" d="M0 207H600V320H0Z" />
      <g :stroke="`url(#${id}-light)`" fill="none">
        <path
          v-for="n in 16"
          :key="n"
          :d="`M0 ${207 + n * 5} q160 ${n * -2} 320 0 t320 0`"
          :stroke-width="4 - n * 0.22"
        />
      </g>
      <path fill="#bf0948" fill-opacity=".56" d="M0 200Q100 164 270 264T600 249V320H0Z" />
      <path fill="#8c0742" fill-opacity=".46" d="M0 252C165 178 259 388 600 263V320H0Z" />
    </template>
    <template v-else>
      <defs>
        <radialGradient :id="id + '-night'" cx="74%" cy="32%" r="82%">
          <stop stop-color="#7679ff" />
          <stop offset=".52" stop-color="#4433c9" />
          <stop offset="1" stop-color="#170e56" />
        </radialGradient>
        <linearGradient :id="id + '-signal'">
          <stop stop-color="#e974ff" />
          <stop offset=".38" stop-color="#a777ff" />
          <stop offset=".68" stop-color="#85faff" />
          <stop offset="1" stop-color="#478bff" />
        </linearGradient>
        <linearGradient :id="id + '-moon'" x1="0" y1="0" x2=".4" y2="1">
          <stop stop-color="#efffff" />
          <stop offset=".62" stop-color="#79dafa" />
          <stop offset="1" stop-color="#6482ff" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path :fill="`url(#${id}-night)`" d="M0 0h600v320H0z" />
      <circle cx="428" cy="152" r="108" :fill="`url(#${id}-moon)`" />
      <g fill="none" :stroke="`url(#${id}-signal)`" stroke-width="1.6">
        <path
          v-for="i in 42"
          :key="i"
          :d="`M-10 ${170 + i * 3} C170 ${350 - i * 6} 220 ${420 - i * 8} 360 ${190 + i * 2} S520 ${120 + i * 6} 620 ${107 + i * 4}`"
        />
      </g>
      <g fill="none" stroke="#f8aaff" stroke-width="1.4" stroke-opacity=".62">
        <path
          v-for="i in 22"
          :key="i"
          :d="`M-10 ${240 + i * 6} C230 ${100 + i * 8} 370 ${450 - i * 3} 620 ${155 + i * 5}`"
        />
      </g>
    </template>
  </svg>
</template>
