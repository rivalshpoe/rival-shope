using System.Globalization;
using System.Text.RegularExpressions;

namespace Store.Domain.Rules;

/// <summary>Orders size labels from smallest to largest: XS, S, M, L, XL, XXL, 3XL…, then numeric sizes, then anything else by name.</summary>
public static partial class SizeOrder
{
    public static IOrderedEnumerable<T> OrderBySize<T>(this IEnumerable<T> source, Func<T, string?> label) =>
        source.OrderBy(x => Rank(label(x))).ThenBy(x => label(x), StringComparer.OrdinalIgnoreCase);

    public static double Rank(string? label)
    {
        var text = (label ?? string.Empty).Trim().ToUpperInvariant();
        var letter = LetterSize().Match(text);
        if (letter.Success)
        {
            var x = letter.Groups["n"].Length > 0 ? int.Parse(letter.Groups["n"].Value, CultureInfo.InvariantCulture) : letter.Groups["x"].Length;
            // A range such as "S/M" sits between its first size and the next one.
            var range = letter.Groups["range"].Success ? 0.5 : 0;
            return range + letter.Groups["base"].Value switch { "S" => 100 - x, "M" => 200, _ => 300 + x };
        }

        var number = Number().Match(text);
        return number.Success ? 1000 + double.Parse(number.Value, CultureInfo.InvariantCulture) : double.MaxValue;
    }

    // "3XL" has a count, "XXL" repeats the X; "M" takes neither.
    [GeneratedRegex(@"^(?:(?<n>[1-9])X|(?<x>X{0,9}))(?<base>[SL]|(?<!X)M)(?<range>\s*[/-].+)?$", RegexOptions.CultureInvariant)]
    private static partial Regex LetterSize();

    [GeneratedRegex(@"\d{1,6}(\.\d{1,3})?", RegexOptions.CultureInvariant)]
    private static partial Regex Number();
}
