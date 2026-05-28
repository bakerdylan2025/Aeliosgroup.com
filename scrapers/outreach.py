import argparse
import json
import sys

def send_outreach(method, name, contact, case_number, amount):
    """
    Simulates sending an automated message via Twilio (SMS) or SendGrid (Email).
    """
    templates = {
        "sms": f"Hi {name}, this is Aelios Group. We found unclaimed funds (${amount}) from your {case_number} case. Text YES to start recovery.",
        "email": f"Subject: Important: Unclaimed Funds Found for {name}\n\nDear {name},\n\nOur system identified ${amount} in surplus funds from Case {case_number}..."
    }

    message = templates.get(method.lower(), "Method not supported")
    
    # Mock API call
    print(f"[*] Dispatching {method.upper()} to {contact}...")
    print(f"[>] Content: {message}")
    
    return {
        "success": True,
        "method": method,
        "recipient": contact,
        "timestamp": "2026-05-28T12:00:00Z"
    }

def main():
    parser = argparse.ArgumentParser(description='Aelios Outreach Engine')
    parser.add_argument('--method', required=True, choices=['sms', 'email'])
    parser.add_argument('--name', required=True)
    parser.add_argument('--contact', required=True)
    parser.add_argument('--case', required=True)
    parser.add_argument('--amount', required=True)
    args = parser.parse_args()

    data = send_outreach(args.method, args.name, args.contact, args.case, args.amount)
    print(json.dumps(data))

if __name__ == "__main__":
    main()
