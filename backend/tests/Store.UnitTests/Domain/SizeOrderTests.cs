using Store.Domain.Rules;

namespace Store.UnitTests.Domain;

public class SizeOrderTests
{
    [Theory]
    [InlineData("XXL,S,XL,3XL,L,M", "S,M,L,XL,XXL,3XL")]
    [InlineData("4XL,xl,2XL,XS,s,XXS,XXXL", "XXS,XS,s,xl,2XL,XXXL,4XL")]
    [InlineData("42,38,40.5,100,40", "38,40,40.5,42,100")]
    [InlineData("Free,L/XL,40,S/M,S,L", "S,S/M,L,L/XL,40,Free")]
    public void Sizes_are_ordered_from_smallest_to_largest(string input, string expected) =>
        Assert.Equal(expected, string.Join(',', input.Split(',').OrderBySize(x => x)));

    [Fact]
    public void Missing_label_does_not_throw() => Assert.Equal(double.MaxValue, SizeOrder.Rank(null));
}
