// The picker kit ("pick, don't type"): controls shaped like what they hold, for everything that comes from a known set
// or has a shape. Their styles are theme/pick.css.
export { PickField, useFieldIds, type FieldText } from "./field";
export { Popover, type PopoverProps } from "./Popover";
export { Segmented, SegmentedControl, type SegmentOption, type SegmentedControlProps } from "./Segmented";
export { Chips, ChipChoice, type ChipOption } from "./Chips";
export { Combo, MultiCombo, type ComboProps, type MultiComboProps, type CustomValue } from "./Combo";
export { rankOptions, rankAll, groupOptions, fold, type ComboOption } from "./rank";
export { Stepper, StepperControl, Presets, type StepperProps, type StepperControlProps } from "./Stepper";
export { clamp, clampStep, decimalsOf, rangeError, splitDuration, joinDuration, durationLabel, unitsFor, UNIT_SECONDS, UNIT_NAMES, type DurationUnit, type StepRange } from "./numbers";
export { DurationPicker, type DurationPickerProps } from "./Duration";
export { TimeList, TimePicker, TimePanel, typedPart, type TimeListProps, type TimePickerProps } from "./Time";
export { parseTime, formatTime, sortTimes, monthGrid, toLocalValue, fromLocalValue, dayKey, weekStart, type TimeOfDay, type GridDay } from "./clock";
export { DateTimePicker, type DateTimePickerProps } from "./DateTime";
export { Swatches, type SwatchesProps } from "./Swatches";
export { TokenList, unfinishedToken, type TokenListProps } from "./TokenList";
export { splitTokens, addTokens } from "./tokens";
export { FileDrop, fileSize, accepts, type FileDropProps } from "./FileDrop";
export { CodeField, codeDigits, type CodeFieldProps } from "./CodeField";
export { SecretField, type SecretFieldProps } from "./SecretField";
export { HoldToConfirm, type HoldToConfirmProps } from "./HoldToConfirm";
export { holdStep, holdProgress, holdStrayed, HOLD_IDLE, HOLD_SLOP_PX, ARMED_MS, type HoldState, type HoldEvent, type HoldPhase, type HoldNote } from "./hold";
export { customZone, zoneOptions, zoneOffset, WEEKDAYS, type Weekday } from "./zones";
