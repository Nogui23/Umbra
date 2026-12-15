using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;

namespace Umbra.App;

/// <summary>
/// Markdown as GitHub writes the notes of a release (headings, bullets with their levels, paragraphs, **bold**,
/// `code`, [links](…)), shown as plain text blocks. Links show only their text: nothing in the notes can be opened.
/// </summary>
static partial class Markdown
{
    public static IEnumerable<FrameworkElement> Blocks(string markdown)
    {
        TextBlock? paragraph = null;
        var first = true;
        foreach (var raw in markdown.Replace("\r", "").Split('\n'))
        {
            if (raw.Trim().Length == 0) { paragraph = null; continue; }

            if (HeadingRegex().Match(raw) is { Success: true } heading)
            {
                paragraph = null;
                var block = Text(heading.Groups[1].Value);
                block.FontWeight = FontWeights.SemiBold;
                block.FontSize = 15;
                block.Foreground = Brush("TextBrush");
                block.Margin = new Thickness(0, first ? 0 : 14, 0, 4);
                first = false;
                yield return block;
            }
            else if (BulletRegex().Match(raw) is { Success: true } bullet)
            {
                paragraph = null;
                var level = Math.Min(3, bullet.Groups[1].Value.Replace("\t", "  ").Length / 2);
                var row = new DockPanel { Margin = new Thickness(level * 18, 3, 0, 3) };
                var dot = new TextBlock { Text = level == 0 ? "•" : "◦", Width = 16, Foreground = Brush("MutedBrush"), FontSize = 13.5 };
                DockPanel.SetDock(dot, Dock.Left);
                row.Children.Add(dot);
                row.Children.Add(Text(bullet.Groups[2].Value));
                first = false;
                yield return row;
            }
            else if (paragraph is not null)
            {
                AddInline(paragraph, " " + raw.Trim()); // the same paragraph goes on
            }
            else
            {
                paragraph = Text(raw.Trim());
                paragraph.Margin = new Thickness(0, 3, 0, 3);
                first = false;
                yield return paragraph;
            }
        }
    }

    static TextBlock Text(string markdown)
    {
        var block = new TextBlock
        {
            TextWrapping = TextWrapping.Wrap,
            Foreground = Brush("MutedBrush"),
            FontSize = 13.5,
            LineHeight = 20,
        };
        AddInline(block, markdown);
        return block;
    }

    static void AddInline(TextBlock block, string text)
    {
        foreach (var part in InlineRegex().Split(text))
        {
            if (part.Length == 0) continue;
            if (part.Length > 4 && part.StartsWith("**") && part.EndsWith("**"))
                block.Inlines.Add(new Run(part[2..^2]) { FontWeight = FontWeights.SemiBold, Foreground = Brush("TextBrush") });
            else if (part.Length > 2 && part[0] == '`' && part[^1] == '`')
                block.Inlines.Add(new Run(part[1..^1]) { FontFamily = new FontFamily("Cascadia Mono, Consolas"), FontSize = 12.5 });
            else if (LinkRegex().Match(part) is { Success: true } link)
                block.Inlines.Add(new Run(link.Groups[1].Value));
            else
                block.Inlines.Add(new Run(ItalicRegex().Replace(part, "$1$2")));
        }
    }

    static Brush Brush(string key) => (Brush)Application.Current.Resources[key];

    [GeneratedRegex(@"^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$")]
    private static partial Regex HeadingRegex();

    [GeneratedRegex(@"^(\s*)[-*+]\s+(.*)$")]
    private static partial Regex BulletRegex();

    [GeneratedRegex(@"(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]*\))")]
    private static partial Regex InlineRegex();

    [GeneratedRegex(@"^\[([^\]]+)\]\([^)]*\)$")]
    private static partial Regex LinkRegex();

    [GeneratedRegex(@"(^|\s)_([^_]+)_(?=\s|$|[.,;:])")]
    private static partial Regex ItalicRegex();
}
