using Store.Domain.Common;

namespace Store.Domain.Entities;

/// <summary>A browser/phone that receives admin Web Push notifications (RFC 8030 endpoint + RFC 8291 keys).</summary>
public class PushSubscription : AuditableEntity
{
    public string Endpoint { get; set; } = string.Empty;
    public string P256dh { get; set; } = string.Empty;
    public string Auth { get; set; } = string.Empty;
}
