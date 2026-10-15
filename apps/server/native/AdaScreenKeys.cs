using System;
using System.Collections.Generic;

internal static partial class AdaScreen
{
    static readonly Dictionary<string, ushort> NamedKeys = new Dictionary<string, ushort> {
        { "Escape", 0x1B }, { "Enter", 0x0D }, { "Tab", 0x09 }, { "Space", 0x20 },
        { "ArrowUp", 0x26 }, { "ArrowDown", 0x28 }, { "ArrowLeft", 0x25 }, { "ArrowRight", 0x27 },
        { "Home", 0x24 }, { "End", 0x23 }, { "PageUp", 0x21 }, { "PageDown", 0x22 },
        { "Backspace", 0x08 }, { "Delete", 0x2E }, { "Insert", 0x2D }, { "CapsLock", 0x14 },
        { "PrintScreen", 0x2C }, { "Pause", 0x13 }, { "ScrollLock", 0x91 }, { "NumLock", 0x90 },
        { "Comma", 0xBC }, { "Period", 0xBE }, { "Slash", 0xBF }, { "Backslash", 0xDC },
        { "Semicolon", 0xBA }, { "Quote", 0xDE }, { "Minus", 0xBD }, { "Equal", 0xBB },
        { "BracketLeft", 0xDB }, { "BracketRight", 0xDD }, { "Backquote", 0xC0 },
        { "NumpadAdd", 0x6B }, { "NumpadSubtract", 0x6D }, { "NumpadMultiply", 0x6A },
        { "NumpadDivide", 0x6F }, { "NumpadDecimal", 0x6E }, { "NumpadEnter", 0x0D },
    };
    static ushort KeyCode(string key)
    {
        if (key != null && key.Length == 1 && (key[0] >= 'A' && key[0] <= 'Z' || key[0] >= '0' && key[0] <= '9')) return key[0];
        int number;
        if (key != null && key.StartsWith("F") && Int32.TryParse(key.Substring(1), out number) && number >= 1 && number <= 24) return (ushort)(0x70+number-1);
        if (key != null && key.Length == 7 && key.StartsWith("Numpad") && key[6] >= '0' && key[6] <= '9') return (ushort)(0x60+key[6]-'0');
        ushort value; if (key == null || !NamedKeys.TryGetValue(key, out value)) throw new InvalidOperationException("Supply an available key and optional separate modifiers.");
        return value;
    }
    static uint KeyFlags(string name, ushort key) { return key >= 0x21 && key <= 0x2E || name == "NumpadEnter" || name == "NumpadDivide" || name == "NumLock" ? 1u : 0u; }
    static List<Input> Modifiers(string[] names, bool release)
    {
        List<Input> result = new List<Input>(); HashSet<string> distinct = new HashSet<string>();
        if (names == null) return result;
        foreach (string name in names) {
            if (!distinct.Add(name)) throw new InvalidOperationException("Do not repeat a modifier.");
            ushort key = name == "Control" ? (ushort)0x11 : name == "Shift" ? (ushort)0x10 : name == "Alt" ? (ushort)0x12 : name == "Windows" ? (ushort)0x5B : (ushort)0;
            if (key == 0) throw new InvalidOperationException("Use Control, Shift, Alt or Windows modifiers.");
            result.Add(KeyInput(key, release ? 2u : 0u));
        }
        if (release) result.Reverse(); return result;
    }
}
