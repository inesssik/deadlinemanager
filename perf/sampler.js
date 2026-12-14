// CPU і RAM контейнера сервісу з Docker API (раз на секунду). Окремий контейнер: вимір не
// витрачає CPU сервісу, а годинник той самий, що й у k6.
const res = await fetch(`http://docker/containers/${process.argv[2]}/stats?stream=true`, {
  unix: '/var/run/docker.sock',
});
const decoder = new TextDecoder();
let buffer = '';
for await (const chunk of res.body) {
  buffer += decoder.decode(chunk, { stream: true });
  const lines = buffer.split('\n');
  buffer = lines.pop();
  for (const line of lines) {
    const { read, cpu_stats: cpu, memory_stats: memory } = JSON.parse(line);
    if (!memory.usage) continue; // контейнер ще або вже не працює
    console.log(
      JSON.stringify({
        at: Date.parse(read),
        cpuMs: cpu.cpu_usage.total_usage / 1e6,
        throttledMs: (cpu.throttling_data?.throttled_time ?? 0) / 1e6,
        ramMb: (memory.usage - (memory.stats?.inactive_file ?? 0)) / 1024 ** 2,
      }),
    );
  }
}
