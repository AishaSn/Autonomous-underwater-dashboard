import cv2
import numpy as np

from skimage.color import rgb2lab
from skimage.metrics import peak_signal_noise_ratio
from skimage.metrics import structural_similarity

# ==========================================
# UIQM - Underwater Image Quality Measure
# ==========================================

def trimmed_statistics(values, alpha=0.1):

    values = np.sort(values.ravel())

    n = values.size
    trim = int(alpha * n)

    if trim > 0:
        trimmed = values[trim:n - trim]
    else:
        trimmed = values

    mean = np.mean(trimmed)

    variance = np.mean(
        (values - mean) ** 2
    )

    return mean, variance


# ==========================================
# UICM - Colorfulness
# ==========================================

def calculate_uicm(image):

    image = image.astype(np.float64)

    b, g, r = cv2.split(image)

    rg = r - g

    yb = (r + g) / 2.0 - b

    mu_rg, var_rg = trimmed_statistics(rg)

    mu_yb, var_yb = trimmed_statistics(yb)

    color_bias = np.sqrt(
        mu_rg ** 2 + mu_yb ** 2
    )

    color_variation = np.sqrt(
        var_rg + var_yb
    )

    uicm = (
        -0.0268 * color_bias
        + 0.1586 * color_variation
    )

    return float(uicm)


# ==========================================
# EME - Enhancement Measure Estimation
# ==========================================

def calculate_eme(image, block_size=10):

    height, width = image.shape

    total = 0.0
    blocks = 0

    for y in range(0, height - block_size + 1,
                   block_size):

        for x in range(0, width - block_size + 1,
                       block_size):

            block = image[
                y:y + block_size,
                x:x + block_size
            ]

            maximum = np.max(block)
            minimum = np.min(block)

            if maximum > 0 and minimum > 0:

                total += np.log(
                    maximum / minimum
                )

            blocks += 1

    if blocks == 0:
        return 0.0

    return float(2.0 * total / blocks)


# ==========================================
# UISM - Sharpness
# ==========================================

def calculate_uism(image):

    image = image.astype(np.float64)

    b, g, r = cv2.split(image)

    def channel_sharpness(channel):

        gx = cv2.Sobel(
            channel,
            cv2.CV_64F,
            1, 0,
            ksize=3
        )

        gy = cv2.Sobel(
            channel,
            cv2.CV_64F,
            0, 1,
            ksize=3
        )

        magnitude = np.sqrt(
            gx ** 2 + gy ** 2
        )

        maximum = np.max(magnitude)

        if maximum > 0:

            magnitude = (
                magnitude / maximum
            ) * 255.0

        weighted = channel * magnitude

        return calculate_eme(weighted)

    r_score = channel_sharpness(r)
    g_score = channel_sharpness(g)
    b_score = channel_sharpness(b)

    uism = (
        0.299 * r_score
        + 0.587 * g_score
        + 0.114 * b_score
    )

    return float(uism)


# ==========================================
# UIConM - Contrast
# ==========================================

def calculate_uiconm(image, block_size=10):

    image = image.astype(np.float64)

    height, width = image.shape[:2]

    total = 0.0
    blocks = 0

    for y in range(0, height - block_size + 1,
                   block_size):

        for x in range(0, width - block_size + 1,
                       block_size):

            block = image[
                y:y + block_size,
                x:x + block_size
            ]

            maximum = np.max(block)
            minimum = np.min(block)

            denominator = maximum + minimum

            if denominator > 0:

                contrast = (
                    maximum - minimum
                ) / denominator

                if contrast > 0:

                    total += (
                        contrast * np.log(contrast)
                    )

            blocks += 1

    if blocks == 0:
        return 0.0

    return float(-total / blocks)


# ==========================================
# Final UIQM
# ==========================================

def calculate_uiqm(image):

    uicm = calculate_uicm(image)

    uism = calculate_uism(image)

    uiconm = calculate_uiconm(image)

    uiqm = (
        0.0282 * uicm
        + 0.2953 * uism
        + 3.5753 * uiconm
    )

    return float(uiqm)

# ==========================================
# UCIQE
# ==========================================

def calculate_uciqe(image):

    rgb = cv2.cvtColor(
        image, cv2.COLOR_BGR2RGB
    ).astype(np.float64) / 255.0

    lab = rgb2lab(rgb)

    l = lab[:, :, 0] / 100.0
    a = lab[:, :, 1] / 100.0
    b = lab[:, :, 2] / 100.0

    chroma = np.sqrt(a ** 2 + b ** 2)

    # Chroma standard deviation
    sigma_c = np.std(chroma)

    # Luminance contrast
    contrast_l = (
        np.percentile(l, 99)
        - np.percentile(l, 1)
    )

    # Average saturation
    saturation = chroma / np.maximum(
        np.sqrt(chroma ** 2 + l ** 2),
        1e-8
    )

    mean_s = np.mean(saturation)

    uciqe = (
        0.4680 * sigma_c
        + 0.2745 * contrast_l
        + 0.2576 * mean_s
    )

    return float(uciqe)


# ==========================================
# PSNR
# ==========================================

def calculate_psnr(original, enhanced):

    if np.array_equal(original, enhanced):
        return None

    value = peak_signal_noise_ratio(
        original,
        enhanced,
        data_range=255
    )

    return float(value)


# ==========================================
# SSIM
# ==========================================

def calculate_ssim(original, enhanced):

    min_dimension = min(original.shape[:2])

    if min_dimension < 3:
        return None

    win_size = min(7, min_dimension)

    if win_size % 2 == 0:
        win_size -= 1

    value = structural_similarity(
        original,
        enhanced,
        channel_axis=2,
        data_range=255,
        win_size=win_size
    )

    return float(value)


# ==========================================
# Combined quality metrics
# ==========================================

def calculate_quality_metrics(original, enhanced):

    # Calculate UIQM
    original_uiqm = calculate_uiqm(original)

    enhanced_uiqm = calculate_uiqm(enhanced)

    # Calculate UCIQE
    original_uciqe = calculate_uciqe(original)

    enhanced_uciqe = calculate_uciqe(enhanced)

    # Calculate reference-based metrics
    psnr = calculate_psnr(original, enhanced)

    ssim = calculate_ssim(original, enhanced)

    return {

        "uiqm": round(enhanced_uiqm, 4),

        "uiqm_original": round(
            original_uiqm, 4
        ),

        "uiqm_delta": round(
            enhanced_uiqm - original_uiqm,
            4
        ),

        "uciqe": round(enhanced_uciqe, 4),

        "uciqe_original": round(
            original_uciqe, 4
        ),

        "uciqe_delta": round(
            enhanced_uciqe - original_uciqe,
            4
        ),

        "psnr": (
            round(psnr, 2)
            if psnr is not None
            else None
        ),

        "ssim": (
            round(ssim, 4)
            if ssim is not None
            else None
        ),

        "identical": bool(
            np.array_equal(original, enhanced)
        )
    }