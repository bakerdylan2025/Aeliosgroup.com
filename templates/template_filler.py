import argparse

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--type', choices=['email', 'letter'])
    parser.add_argument('--heir_name')
    parser.add_argument('--case_number')
    parser.add_argument('--county')
    parser.add_argument('--amount')
    args = parser.parse_args()

    if args.type == 'email':
        print(f"Subject: Surplus Funds Claim - Case {args.case_number}")
        print(f"Dear {args.heir_name},")
        print(f"We have identified surplus funds in the amount of {args.amount} from your foreclosure case in {args.county}.")
    else:
        print(f"AELIOS GROUP - OFFICIAL NOTICE")
        print(f"To: {args.heir_name}")
        print(f"RE: Case {args.case_number} in {args.county}")

if __name__ == "__main__":
    main()
