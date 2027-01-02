/** Website sources attached to the spheres of a channel, as ordinary source entries. */
export function telegramAiPostingSphereSources(config: Record<string, any>) {
  return (Array.isArray(config.spheres) ? config.spheres : [])
    .flatMap((sphere: any) =>
      Array.isArray(sphere?.sources)
        ? sphere.sources
            .slice(0, 10)
            .flatMap((value: unknown, index: number) => {
              if (typeof value !== 'string') return [];
              try {
                const url = new URL(value);
                if (url.protocol !== 'https:' || url.username || url.password)
                  return [];
                url.hash = '';
                return [
                  {
                    id: `sphere-${String(sphere.id).slice(0, 80)}-${index}`,
                    type: 'website',
                    value: url.toString(),
                    enabled: true,
                    useImages: false,
                  },
                ];
              } catch {
                return [];
              }
            })
        : [],
    )
    .slice(0, 30);
}
