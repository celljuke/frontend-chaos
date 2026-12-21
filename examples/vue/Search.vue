<script setup lang="ts">
import { ref, watch } from "vue";
const query = ref("");
const result = ref("Idle");
const pending = ref(0);
watch(query, async (value, _, onCleanup) => {
  let current = true;
  onCleanup(() => {
    current = false;
  });
  if (!value) {
    result.value = "Idle";
    return;
  }
  pending.value++;
  try {
    const response = await fetch("/search?q=" + encodeURIComponent(value));
    if (!response.ok) throw Error("Search failed");
    const data = await response.json();
    if (current) result.value = data.result;
  } catch {
    if (current) result.value = "Search failed";
  } finally {
    pending.value--;
  }
});
</script>
<template>
  <main>
    <label>City <input id="query" v-model="query" /></label>
    <output id="fixed">{{ result }}</output>
    <p id="status">{{ pending ? "Pending" : "Settled" }}</p>
  </main>
</template>
