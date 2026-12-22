def label_prompt(label, context):
    user_content = f"""Analyze the input label and output a clean, generic product description.

        Strict Rules:
        1. **Identify the Category:** You MUST convert the input into its generic product type (e.g., 'iPhone 13' -> 'Smartphone', 'Air Jordan' -> 'Basketball Shoes').
        2. **Remove Brand Names:** Do not include the manufacturer or brand name (e.g., remove 'Samsung', 'Nike', 'Apple', 'Sony') unless it is essential to describe the object type (e.g., 'Jeep').
        3. **Keep Key Specs:** Retain important technical details (e.g., '5G', '128GB', 'Wireless', 'Men\'s').
        4. **No Fluff:** Remove marketing words ('Promo', 'Best', 'Sale').
        5. **Output:** Return ONLY the cleaned descriptive string between <response> and </response> tags
        Examples:
        Input: 'SAM GAL S21 5G 128GB PROMO!!'
        Output: <response>5G Smartphone 128GB</response>

        Input: 'NK Air Zoom Pegasus 38 M - RUN'
        Output: <response>Men's Running Shoes</response>

        Input: 'PXL 5 GOOGLE 128'
        Output: <response>Smartphone 128GB</response>

        Input: '{label}'
        Output:"""

    if context:
        user_content = f"Product Context: {context}\n\n" + user_content
    return user_content


def judge_prompt(source_label, augmented_label, ground_truth):
    prompt = f"""
            You are an expert Search Relevance Evaluator for a Retrieval-Augmented Generation (RAG) system. Your task is to rate the quality of an "Augmented Label" by comparing it to a "Ground Truth" label, using the "Source Label" for context.

            ### Input Data
            * **Source Label:** {source_label} (The original raw query)
            * **Augmented Label:** {augmented_label} (The generated expansion/normalization)
            * **Ground Truth:** {ground_truth} (The expected correct category or intent)

            ### Evaluation Criteria
            Score the semantic similarity and correctness on a scale from 0.0 to 1.0 based on the following rules:

            1.  **Core Meaning (Highest Priority):** The Augmented Label must match the intent and category of the Ground Truth.
            2.  **Brand/Entity Constraints:**
                * **Bad:** If the Ground Truth is a generic category (e.g., "smartphone") and the Augmented Label contains ONLY a specific brand or commercial name (e.g., "Pixel 5"), penalize the score heavily (near 0.0).
                * **Good:** Specific brands are allowed ONLY if the generic product type is also present (e.g., "Pixel 5 smartphone" is acceptable).
            3.  **No Fluff:** The Augmented Label should not contain marketing buzzwords (e.g., "Best," "Amazing," "Cheap") or unnecessary filler words.
            4.  **Language Agnostic:** Ignore language differences; focus purely on semantic meaning.

            ### Scoring Rubric
            * **1.0 (Perfect):** The Augmented Label conveys the exact same meaning as the Ground Truth, matches the category, and contains no fluff.
            * **0.5 (Partial):** The Augmented Label captures the general meaning but misses the specific product category (e.g., listing a brand name without the product type) or includes minor fluff.
            * **0.0 (Fail):** The Augmented Label is unrelated, misleading, purely a specific commercial name without a category (when GT is a category), or uses heavy marketing language.

            ### Output
            Return **ONLY** the numeric score (e.g., 0.8). Do not add explanations or text.
        """
    return prompt


def ranking_prompt(query, products, context):
    products_formatted = "\n".join([f"{i}: {p}" for i, p in enumerate(products)])

    prompt = f"""
    You are a search ranking expert.
    Query: "{query}"

    Products:
    {products_formatted}

    Rank the products above based on their relevance to the query.
    Return the result as a JSON list of integers between <response> and </response> tags, representing the indices of the products in descending order of relevance.
    Do not include any explanation, just the JSON list.
    Example output: <response>[1, 0, 3, 2]</response>
    """

    if context:
        prompt = f"Product Context: {context}\n\n" + prompt
    return prompt
