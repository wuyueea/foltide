using System.Runtime.InteropServices;
using System.Security.Cryptography;

static class Credential
{
    // Compare the original UTF-16 code units without normalization or replacement characters.
    public static bool Matches(string? supplied,string expected) =>
        supplied != null && CryptographicOperations.FixedTimeEquals(
            MemoryMarshal.AsBytes(supplied.AsSpan()),MemoryMarshal.AsBytes(expected.AsSpan()));
}
