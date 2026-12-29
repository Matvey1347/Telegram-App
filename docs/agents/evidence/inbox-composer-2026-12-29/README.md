# CRM composer manual check

Temporary local harness rendered the real composer and styles at 390 CSS pixels. Keyboard-open screenshots use a focused editor and a simulated 300px reduction in visible height; they do not represent a physical keyboard.

| Theme | Keyboard | Visible height | Composer bounds | Editor and button center Y |
| --- | --- | ---: | --- | ---: |
| Light | Closed | 844px | x=8, y=780, 374×56px | 808px |
| Dark | Closed | 844px | x=8, y=780, 374×56px | 808px |
| Light | Simulated open | 544px | x=8, y=480, 374×56px | 508px |
| Dark | Simulated open | 544px | x=8, y=480, 374×56px | 508px |

All cases have 8px side and bottom insets when the safe area is zero. With `--chat-safe-bottom: 34px` injected, the measured bottom inset is 34px. The screenshots use synthetic content.
