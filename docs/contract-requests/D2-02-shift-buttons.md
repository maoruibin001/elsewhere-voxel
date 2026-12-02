# D2 慢行输入位

请在 `src/contracts/services/player-input.ts` 的 `PlayerInputSample.buttons` 注释中追加第 5 位对应 `ShiftLeft`、第 6 位对应 `ShiftRight`。两位必须独立记录。任一按住即慢行，双键按住后释放其中一个仍慢行。第 0–4 位仍依次为 W、A、S、D、Space。

`player-input@1` 的现有调用面和日志形状继续适用。旧 v1 轨迹的新增位自然为 0，现有回放代码可以读入。此前版本的回放读取器仅接受第 0–4 位，处理带 Shift 的日志时需使用更新后的读取器。同步记录本次增量与旧记录兼容性。
